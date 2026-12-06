import { resolve } from "node:path";
import { changing, commonCauses, station } from "agent-cli-kernel";
import {
  noInput,
  preconditionUnmet,
  stateReportIdentity,
  wikiCoreCauses,
  wikiOption,
  wikiStateFolders,
  withWikiRoot,
  sectionAccessFor,
} from "agent-wiki-core/commands";
import type { WikiCoreOptions } from "agent-wiki-core/commands";
import { assertCalendars } from "../../src/shared/calendar/rules.ts";
import { selectItemStore } from "../../src/shared/item-store/identity.ts";
import { publishSection, readSection } from "agent-wiki-core/notes";
import type {
  BlockAppearance,
  HeaderFieldWrite,
  PreparedSectionPublication,
  PrivacyLevel,
  SectionHeading,
  SurfaceFault,
} from "agent-wiki-core/notes";
import type { FixtureStateHandle } from "./consumer.ts";
import {
  buildAppearance,
  buildSectionEdit,
  parseHeaderFieldWrites,
  parsePrivacyLevel,
  resolveBlockWriteTimes,
  recordOption,
  sectionOption,
  keyOption,
  plainOption,
  writtenOnOption,
  writtenAtOption,
  fieldsOption,
  omitOption,
  headerFieldsOption,
  appearanceOption,
  privacyOption,
} from "./fixture-block-put-options.ts";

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

function sectionScopeResources(
  cli: string,
  environment: Readonly<Record<string, string | undefined>>,
  wikiRoot: string,
): readonly { readonly resource: string; readonly path: string }[] {
  const folders = wikiStateFolders(cli, environment, wikiRoot);
  const selectedStore = folders.resolved
    ? selectItemStore(wikiRoot, folders.itemStore)
    : null;
  if (selectedStore !== null && selectedStore.ok) {
    return [
      { resource: "wiki", path: wikiRoot },
      { resource: "item-store", path: selectedStore.selection.path },
    ];
  }
  return [{ resource: "wiki", path: wikiRoot }];
}

function resolveFixtureRoot(coreOptions: WikiCoreOptions, rawWiki: string) {
  const profile =
    coreOptions.noteSurface === undefined
      ? undefined
      : coreOptions.noteSurface({
          wikiRoot: resolve(rawWiki),
          families: [],
        }).profile;
  return withWikiRoot(rawWiki, (root) => root, profile);
}

type SectionCommitOutcome = Awaited<
  ReturnType<PreparedSectionPublication["commit"]>
>;

function isLandedOutcome(outcome: SectionCommitOutcome | null): boolean {
  return (
    outcome !== null &&
    (outcome.kind === "written" || outcome.kind === "unchanged")
  );
}

function preflightStopMessage(fault: SurfaceFault | null): string {
  return fault === null
    ? "Section write stopped before recording."
    : `${fault.kind}: ${fault.repair}`;
}

function unconfirmedCommitMessage(
  outcome: SectionCommitOutcome | null,
): string {
  return outcome?.kind === "unconfirmed"
    ? outcome.repair
    : "Section write did not confirm.";
}

function isUnconfirmedCommit(
  transactionState: string,
  outcome: SectionCommitOutcome | null,
): boolean {
  return (
    transactionState !== "completed" ||
    outcome === null ||
    outcome.kind === "unconfirmed"
  );
}

type ResolvedWrittenAt =
  | { readonly ok: true; readonly writtenAt: string }
  | { readonly ok: false; readonly message: string };

function resolveCommitWrittenAt(
  coreOptions: WikiCoreOptions,
  writtenAt: string | undefined,
): ResolvedWrittenAt {
  if (writtenAt !== undefined) return { ok: true, writtenAt };
  const clockOutcome = assertCalendars({
    calendarTimeZone: coreOptions.calendar?.timeZone,
    relationshipTimeZone: coreOptions.relationship?.timeZone,
    calendarClock: coreOptions.calendar?.clock,
    familyClock: coreOptions.family?.clock,
    ingestionClock: coreOptions.ingestion?.clock,
    relationshipClock: coreOptions.relationship?.clock,
    zone: "optional",
  }).ingestion.read();
  return clockOutcome.ok
    ? { ok: true, writtenAt: clockOutcome.instant.toISOString() }
    : { ok: false, message: `unavailable: ${clockOutcome.message}` };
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
        writtenAtOption,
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
      const rootOutcome = resolveFixtureRoot(coreOptions, parsed["--wiki"]);
      if (!rootOutcome.ok) {
        return context.result(preconditionUnmet(identity), rootOutcome.refusal);
      }
      const wikiRoot = rootOutcome.value;
      const recordId = parsed["--record"];
      const section = parsed["--section"] ?? defaultSection;
      const key = parsed["--key"];
      const plain = parsed["--plain"];
      const writeTimes = resolveBlockWriteTimes({
        rawWrittenOn: parsed["--written-on"],
        rawWrittenAt: parsed["--written-at"],
        fallback:
          coreOptions.ingestion?.clock === undefined &&
          coreOptions.calendar?.clock === undefined
            ? "default-instant"
            : "ingestion-clock",
      });
      if (!writeTimes.ok) {
        return context.result(preconditionUnmet(identity), {
          message: writeTimes.message,
          data: null,
          effects: nothingChanged,
        });
      }
      const appearance = buildAppearance(
        parsed["--appearance"],
        writeTimes.times.writtenOn,
        writeTimes.times.rebuiltAt,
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

      const resolvedWrittenAt = resolveCommitWrittenAt(
        coreOptions,
        writeTimes.times.writtenAt,
      );
      if (!resolvedWrittenAt.ok) {
        return context.result(preconditionUnmet(identity), {
          message: resolvedWrittenAt.message,
          data: null,
          effects: nothingChanged,
        });
      }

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
        outcome: SectionCommitOutcome | null;
      } = { preflightFault: null, outcome: null };

      const scopeResources = sectionScopeResources(
        cli,
        coreOptions.environment,
        wikiRoot,
      );

      const txOutcome = await state.transaction(
        context.state,
        {
          command: identity,
          scope: { resources: scopeResources },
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
                writtenAt: resolvedWrittenAt.writtenAt,
              });
            },
            () => Promise.resolve(isLandedOutcome(stateHolder.outcome)),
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
      const commitOutcome = stateHolder.outcome;
      if (commitOutcome?.kind === "refused") {
        return context.result(preconditionUnmet(identity), {
          message: `${commitOutcome.fault.kind}: ${commitOutcome.fault.repair}`,
          data: null,
          effects: nothingChanged,
        });
      }
      if (txOutcome.proof.transactionState === "unchanged") {
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_INGESTION_UNAVAILABLE",
          },
          {
            message: preflightStopMessage(stateHolder.preflightFault),
            data: null,
            effects: nothingChanged,
          },
        );
      }
      if (
        isUnconfirmedCommit(txOutcome.proof.transactionState, commitOutcome)
      ) {
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
          },
          {
            message: unconfirmedCommitMessage(commitOutcome),
            data: null,
            transaction: txOutcome.proof,
          },
        );
      }
      const landedKind =
        commitOutcome?.kind === "unchanged" ? "unchanged" : "written";
      for (const warning of prepared.publication.warnings) {
        process.stderr.write(`${warning}\n`);
      }
      return context.result(
        {
          commandIdentity: identity,
          causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
        },
        {
          message: `Section block "${key}" ${landedKind}.`,
          data: {
            outcome: landedKind,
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
