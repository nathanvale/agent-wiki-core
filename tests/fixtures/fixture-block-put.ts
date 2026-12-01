import { changing, commonCauses, station } from "agent-cli-kernel";
import {
  noInput,
  preconditionUnmet,
  stateReportIdentity,
  stringOption,
  wikiCoreCauses,
  wikiOption,
  withWikiRoot,
  sectionAccessFor,
} from "agent-wiki-core/commands";
import type { WikiCoreOptions } from "agent-wiki-core/commands";
import { publishSection, readSection } from "agent-wiki-core/notes";
import type {
  BlockAppearance,
  HeaderFieldWrite,
  HeaderValue,
  ObservedBlock,
  PrivacyLevel,
  PublishOutcome,
  SectionEditEntry,
  SectionHeading,
  SurfaceFault,
} from "agent-wiki-core/notes";
import type { FixtureStateHandle } from "./consumer.ts";

const causes = { ...commonCauses, ...wikiCoreCauses } as const;

const stationWords = {
  retryDelayPolicy: { kind: "none" },
  reachability: "required",
  unreachableRationale: null,
} as const;

const nothingChanged = {
  completed: [],
  remaining: [],
  uncertain: [],
  inventoryComplete: true,
} as const;

const recordOption = stringOption("--record", "Record ID to write to.", true);
const sectionOption = stringOption(
  "--section",
  "Section heading to write to.",
  false,
);
const keyOption = stringOption("--key", "Block key to write.", true);
const plainOption = stringOption("--plain", "Plain form of the block.", true);
const writtenOnOption = stringOption(
  "--written-on",
  "Date or timestamp for command or generated appearance.",
  false,
);
const fieldsOption = stringOption(
  "--fields",
  "Single-line provenance fields for the block entry.",
  false,
);
const omitOption = {
  name: "--omit",
  aliases: [],
  summary:
    "Block key to leave out of the section edit; repeat to omit several.",
  required: false,
  repeatable: true,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 256,
    choices: null,
    pattern: null,
  },
} as const;
const headerFieldsOption = stringOption(
  "--header-fields",
  "JSON array of header field writes.",
  false,
);

const appearanceOption = {
  name: "--appearance",
  aliases: [],
  summary: "Block appearance kind.",
  required: false,
  repeatable: false,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 32,
    choices: ["command", "approved", "draft", "generated"],
    pattern: null,
  },
} as const;

const privacyOption = {
  name: "--privacy",
  aliases: [],
  summary: "Privacy level of the target note.",
  required: false,
  repeatable: false,
  value: {
    kind: "string",
    minLength: 1,
    maxLength: 32,
    choices: ["normal", "high", "strictest"],
    pattern: null,
  },
} as const;

function buildAppearance(
  rawKind: string | undefined,
  writtenOn: string,
): BlockAppearance {
  switch (rawKind ?? "command") {
    case "approved":
      return { kind: "approved", folded: true };
    case "draft":
      return { kind: "draft" };
    case "generated":
      return { kind: "generated", rebuiltAt: writtenOn };
    default:
      return { kind: "command", writtenOn };
  }
}

function parsePrivacyLevel(raw: string | undefined): PrivacyLevel {
  if (raw === "high" || raw === "strictest") return raw;
  return "normal";
}

function buildSectionEdit(
  baseBlocks: readonly ObservedBlock[],
  key: string,
  plain: string,
  appearance: BlockAppearance,
  omitKeys: ReadonlySet<string>,
): readonly SectionEditEntry[] {
  const edit: SectionEditEntry[] = [];
  let replaced = false;
  for (const block of baseBlocks) {
    if (block.key === key) {
      if (!replaced) {
        edit.push({ kind: "put", block: { key, plain, appearance } });
        replaced = true;
      }
    } else if (!omitKeys.has(block.key)) {
      edit.push({ kind: "keep", block });
    }
  }
  if (!replaced) {
    edit.push({ kind: "put", block: { key, plain, appearance } });
  }
  return edit;
}

function nonRanCauseCode(
  kind: string,
):
  | "DOMAIN_INGESTION_HELD"
  | "DOMAIN_INGESTION_UNRESOLVED"
  | "DOMAIN_INGESTION_UNAVAILABLE" {
  if (kind === "held-lock" || kind === "busy") return "DOMAIN_INGESTION_HELD";
  if (kind === "unresolved-case") return "DOMAIN_INGESTION_UNRESOLVED";
  return "DOMAIN_INGESTION_UNAVAILABLE";
}

function parseHeaderFieldWrites(
  raw: string | undefined,
):
  | { readonly ok: true; readonly writes: readonly HeaderFieldWrite[] }
  | { readonly ok: false; readonly message: string } {
  if (raw === undefined) return { ok: true, writes: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, message: "Invalid JSON for --header-fields." };
  }
  if (!Array.isArray(parsed)) {
    return { ok: false, message: "--header-fields must be a JSON array." };
  }
  const writes: HeaderFieldWrite[] = [];
  for (const rawItem of parsed) {
    const item: unknown = rawItem;
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return {
        ok: false,
        message: "Each entry in --header-fields must be an object.",
      };
    }
    const record = new Map<string, unknown>(Object.entries(item));
    const name = record.get("name");
    if (typeof name !== "string") {
      return {
        ok: false,
        message: "Each entry in --header-fields must have a string name.",
      };
    }
    const entry: { name: string; value: HeaderValue } = { name, value: null };
    Object.defineProperty(entry, "value", {
      value: record.get("value"),
      enumerable: true,
      writable: true,
      configurable: true,
    });
    writes.push(entry);
  }
  return { ok: true, writes };
}

async function prepareBlockPut(
  coreOptions: WikiCoreOptions,
  wikiRoot: string,
  request: {
    readonly identity: string;
    readonly recordId: string;
    readonly section: SectionHeading;
    readonly key: string;
    readonly plain: string;
    readonly appearance: BlockAppearance;
    readonly fields: string | undefined;
    readonly headerFields: readonly HeaderFieldWrite[];
    readonly privacy: PrivacyLevel;
    readonly omitKeys: ReadonlySet<string>;
  },
) {
  const access = sectionAccessFor(coreOptions, wikiRoot);
  const readOutcome = await readSection(
    access,
    request.recordId,
    request.section,
  );
  if (readOutcome.kind === "refused") return readOutcome;
  const edit = buildSectionEdit(
    readOutcome.section.note.blocks,
    request.key,
    request.plain,
    request.appearance,
    request.omitKeys,
  );
  const fields: Record<string, string> = {};
  if (request.fields !== undefined) {
    Object.defineProperty(fields, request.key, {
      value: request.fields,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return publishSection(access, {
    base: readOutcome.section,
    edit,
    headerFields: request.headerFields,
    fields,
    privacy: request.privacy,
    commandIdentity: request.identity,
  });
}

export function fixtureBlockPutFor<const Cli extends string>(
  cli: Cli,
  coreOptions: WikiCoreOptions,
  state: FixtureStateHandle,
  defaultSection: SectionHeading,
) {
  const identity: `${Cli}.fixture-block.put` = `${cli}.fixture-block.put`;
  const reportStep = {
    kind: "command",
    command: stateReportIdentity(cli),
    args: [],
  } as const;
  const handoff = (reason: string) =>
    ({ handoff: { owner: "human", reason, inspect: [reportStep] } }) as const;

  return changing({
    identity,
    route: ["fixture-block", "put"],
    summary:
      "Write one block to a section through publishSection and record its block entry.",
    input: {
      ...noInput,
      options: [
        wikiOption,
        recordOption,
        sectionOption,
        keyOption,
        plainOption,
        appearanceOption,
        writtenOnOption,
        fieldsOption,
        headerFieldsOption,
        privacyOption,
        omitOption,
      ],
    },
    capabilities: { diagnostics: true },
    effectClass: "external",
    effects: ["section.write"],
    ifNoResult: state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_INGESTION_HELD",
    unresolvedCaseCause: "DOMAIN_INGESTION_UNRESOLVED",
    stations: [
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
        trigger: "The block was written or already matched.",
        repairAction: null,
        guidance: { next: { kind: "done" } },
        independentObservable: `${identity}:written`,
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode:
          "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses,
        trigger: "The wiki, surface, edit or store refused the request.",
        repairAction: "Read the message, fix the precondition, and retry.",
        guidance: {
          next: {
            kind: "instruction",
            text: "Fix the precondition named in the message and run again.",
          },
        },
        independentObservable: `${identity}:precondition`,
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_INGESTION_HELD",
        trigger: "Another write to this wiki is running.",
        repairAction: "Wait for the running write to finish and retry.",
        guidance: handoff("Another write to this wiki is running."),
        independentObservable: `${identity}:held`,
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_INGESTION_UNRESOLVED",
        trigger: "An earlier write to this wiki did not finish.",
        repairAction: "Run the state report to inspect the unfinished write.",
        guidance: handoff("An earlier write to this wiki did not finish."),
        independentObservable: `${identity}:unresolved`,
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
        trigger: "The state folder or preflight stopped the write.",
        repairAction: "Read the message and retry after resolving it.",
        guidance: handoff("The write stopped before recording an effect."),
        independentObservable: `${identity}:unavailable`,
      }),
      station(causes, {
        ...stationWords,
        commandIdentity: identity,
        causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
        trigger: "The write started and did not confirm.",
        repairAction: "Run the command again to finish or settle the write.",
        guidance: handoff("The write started and did not confirm."),
        independentObservable: `${identity}:unconfirmed`,
      }),
    ],
    run: async (parsed, context) => {
      const rootOutcome = withWikiRoot(parsed["--wiki"], (root) => root);
      if (!rootOutcome.ok) {
        return context.result(preconditionUnmet(identity), rootOutcome.refusal);
      }
      const wikiRoot = rootOutcome.value;
      const recordId = parsed["--record"];
      const section = parsed["--section"] ?? defaultSection;
      const key = parsed["--key"];
      const plain = parsed["--plain"];
      const appearance = buildAppearance(
        parsed["--appearance"],
        parsed["--written-on"] ?? "2027-03-01",
      );
      const fields = parsed["--fields"];
      const parsedHeaderFields = parseHeaderFieldWrites(
        parsed["--header-fields"],
      );
      if (!parsedHeaderFields.ok) {
        return context.result(preconditionUnmet(identity), {
          message: parsedHeaderFields.message,
          data: null,
          effects: nothingChanged,
        });
      }
      const privacy = parsePrivacyLevel(parsed["--privacy"]);
      const omitKeys = new Set<string>(parsed["--omit"] ?? []);

      const prepared = await prepareBlockPut(coreOptions, wikiRoot, {
        identity,
        recordId,
        section,
        key,
        plain,
        appearance,
        fields,
        headerFields: parsedHeaderFields.writes,
        privacy,
        omitKeys,
      });
      if (prepared.kind === "refused") {
        return context.result(preconditionUnmet(identity), {
          message: `${prepared.fault.kind}: ${prepared.fault.repair}`,
          data: null,
          effects: nothingChanged,
        });
      }

      const stateHolder: {
        preflightFault: SurfaceFault | null;
        outcome: PublishOutcome | null;
      } = { preflightFault: null, outcome: null };

      const txOutcome = await state.transaction(
        context.state,
        {
          command: identity,
          scope: { resources: [{ resource: "wiki", path: wikiRoot }] },
          supersedeUnresolved: true,
        },
        async (transaction, published) => {
          const preflightOutcome = await prepared.publication.preflight();
          if (preflightOutcome.kind === "refused") {
            stateHolder.preflightFault = preflightOutcome.fault;
            return;
          }
          await transaction.record(
            "section.write",
            async () => {
              stateHolder.outcome = await prepared.publication.commit({
                operationId: published.operationId,
              });
            },
            () =>
              Promise.resolve(
                stateHolder.outcome !== null &&
                  stateHolder.outcome.kind !== "unconfirmed",
              ),
          );
        },
      );

      if (txOutcome.kind !== "ran") {
        return context.result(
          {
            commandIdentity: identity,
            causeCode: nonRanCauseCode(txOutcome.kind),
          },
          {
            message: `Section write refused (${txOutcome.kind}).`,
            data: null,
            effects: nothingChanged,
          },
        );
      }
      if (txOutcome.proof.transactionState === "unchanged") {
        const fault = stateHolder.preflightFault;
        const message =
          fault === null
            ? "Section write stopped before recording."
            : `${fault.kind}: ${fault.repair}`;
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
          },
          { message, data: null, effects: nothingChanged },
        );
      }
      const commitOutcome = stateHolder.outcome;
      if (
        txOutcome.proof.transactionState !== "completed" ||
        commitOutcome === null ||
        commitOutcome.kind === "unconfirmed"
      ) {
        const message =
          commitOutcome?.kind === "unconfirmed"
            ? commitOutcome.repair
            : "Section write did not confirm.";
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
          },
          { message, data: null, transaction: txOutcome.proof },
        );
      }
      return context.result(
        {
          commandIdentity: identity,
          causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
        },
        {
          message: `Section block "${key}" ${commitOutcome.kind}.`,
          data: {
            outcome: commitOutcome.kind,
            recordId,
            section,
            key,
            intentKey: prepared.publication.intentKey,
          },
          transaction: txOutcome.proof,
        },
      );
    },
  });
}
