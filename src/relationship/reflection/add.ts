import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { changing, commonCauses } from "agent-cli-kernel";
import type { StateCapability, TransactionProof } from "agent-cli-kernel";
import type { stateAddon } from "agent-cli-kernel/addons/state";
import { ingestionLimits } from "../../ingestion/rules.ts";
import type { IngestionDeclarations } from "../../ingestion/rules.ts";
import type { NoteSurfaceFactory } from "../../note-surface/rules.ts";
import type { DeclaredCalendar } from "../../shared/calendar/rules.ts";
import type { OpenItemStore } from "../../shared/item-store/database.ts";
import { selectItemStore } from "../../shared/item-store/identity.ts";
import type { ItemStoreSelection } from "../../shared/item-store/identity.ts";
import type { PushWriteOutcome } from "../../shared/item-store/push.ts";
import { localDayOf } from "../../shared/local-day/rules.ts";
import { surfaceRefusalMessage } from "../../shared/note-surface.ts";
import {
  filedRecords,
  resolveFiledRecord,
} from "../../shared/record-resolution.ts";
import { wikiStateFolders } from "../../shared/state-folders.ts";
import type { SuiteFolder } from "../../shared/state-folders.ts";
import {
  noEffects,
  noInput,
  preconditionUnmet,
  stringOption,
  wikiOption,
  withWikiRoot,
} from "../../shared/wiki-command.ts";
import type { WikiHelpGroup } from "../../shared/wiki-command.ts";
import { unattendedOption } from "../../shared/unattended/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import {
  type CaptureCommandOutcome,
  type CaptureWriteRefusal,
  type PreparedCaptureBatch,
  buildCaptureOutcome,
  captureRefusalLine,
  preconditionRefusal,
  prepareCaptureInOpenStore,
  readReflectionText,
  reflectionWriteEffect,
  stripRepairSuffix,
} from "./outcomes.ts";
import { reflectionAddPlainLines } from "./plain/rules.ts";
import {
  buildCaptureLocator,
  captureIdFor,
  parseRefersToOption,
} from "./rules.ts";
import { reflectionAddStationsFor } from "./stations.ts";
import { reflectionAddOwnerRequired } from "./unattended.ts";

const recordOption = stringOption(
  "--record",
  "Record ID of one filed record in an enabled family.",
  true,
);

const textFileOption = stringOption(
  "--text-file",
  "Path to one regular UTF-8 file holding the reflection words, at most 16 KiB.",
  true,
);

const refersToOption = stringOption(
  "--refers-to",
  "Optional local date (YYYY-MM-DD) or span (YYYY-MM-DD..YYYY-MM-DD) the reflection is about.",
  false,
);

type StateHandle = Pick<
  ReturnType<typeof stateAddon>,
  "descriptor" | "transaction"
>;

type CaptureTransactionOutcome =
  | {
      readonly kind: "ran";
      readonly proof: TransactionProof<typeof reflectionWriteEffect>;
    }
  | Exclude<
      Awaited<ReturnType<StateHandle["transaction"]>>,
      { readonly kind: "ran" }
    >;

type CapturePushRunner = (input: {
  readonly state: Pick<StateHandle, "transaction">;
  readonly stateContext: StateCapability<typeof reflectionWriteEffect>;
  readonly identity: string;
  readonly resources: readonly [
    { readonly resource: string; readonly key: string },
  ];
  readonly facts: Readonly<Record<string, unknown>>;
  readonly source: {
    readonly kind: "open-store";
    readonly selection: ItemStoreSelection;
    readonly prepareInOpenStore: (
      openedStore: OpenItemStore,
    ) =>
      | { readonly kind: "ready"; readonly ready: PreparedCaptureBatch }
      | { readonly kind: "refused"; readonly refusal: CaptureWriteRefusal };
  };
}) => Promise<{
  readonly outcome: CaptureTransactionOutcome;
  readonly written: {
    readonly result: PushWriteOutcome | null;
    readonly refusal: CaptureWriteRefusal | null;
    readonly confirmed: boolean;
  };
}>;

type ReflectionAddOptions = {
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly suite?: SuiteFolder;
  readonly declarations: IngestionDeclarations;
  readonly state: StateHandle;
  readonly relationship: RelationshipSettings;
  readonly calendar: DeclaredCalendar;
  readonly noteSurface: NoteSurfaceFactory;
  readonly runPreparedBatchPush: CapturePushRunner;
};

async function resolveRecordTitle(
  surface: ReturnType<NoteSurfaceFactory>,
  recordId: string,
  sectionHeading: string,
): Promise<string> {
  const read = await surface.read(recordId, sectionHeading);
  if (read.kind === "read") {
    const title = read.note.context.title?.trim();
    if (title !== undefined && title !== "") return title;
  }
  return recordId;
}

type CaptureConfig = {
  readonly reflectionSource: string;
  readonly reflectionKind: string;
  readonly sourceDeclaration: IngestionDeclarations["sources"][string];
  readonly maxCharacters: number;
};

function resolveCaptureConfig(options: ReflectionAddOptions):
  | { readonly ok: true; readonly config: CaptureConfig }
  | {
      readonly ok: false;
      readonly refusal: Extract<
        CaptureCommandOutcome,
        { readonly kind: "refused" }
      >;
    } {
  const reflectionSource = options.relationship.reflectionSource;
  const reflectionKind = options.relationship.reflectionKind;
  const sourceDeclaration =
    reflectionSource === undefined
      ? undefined
      : options.declarations.sources[reflectionSource];
  const kindDeclaration =
    reflectionKind === undefined
      ? undefined
      : options.declarations.kinds[reflectionKind];
  if (
    reflectionSource === undefined ||
    reflectionKind === undefined ||
    sourceDeclaration === undefined ||
    kindDeclaration === undefined ||
    kindDeclaration.text === false ||
    kindDeclaration.consent === "required"
  ) {
    const cause =
      kindDeclaration?.consent === "required"
        ? "Reflection kind requires item consent and cannot be used for reflection capture."
        : "Reflection source or reflection kind is not configured for text capture.";
    return {
      ok: false,
      refusal: preconditionRefusal(
        captureRefusalLine(
          cause,
          "select or declare a text-enabled item kind that does not require item consent, configure relationship.reflectionSource and relationship.reflectionKind in wikiCoreFor, then run reflection add again.",
        ),
        "reflection-config",
      ),
    };
  }
  return {
    ok: true,
    config: {
      reflectionSource,
      reflectionKind,
      sourceDeclaration,
      maxCharacters: Math.min(
        kindDeclaration.text.maxCharacters,
        ingestionLimits.textCharacters,
      ),
    },
  };
}

async function verifyFiledRecord(
  surface: ReturnType<NoteSurfaceFactory>,
  recordId: string,
): Promise<Extract<
  CaptureCommandOutcome,
  { readonly kind: "refused" }
> | null> {
  const listed = await filedRecords(surface);
  if (!listed.ok) {
    return preconditionRefusal(
      captureRefusalLine(
        stripRepairSuffix(surfaceRefusalMessage(listed.fault)),
        "fix the wiki note surface problem named above, then run reflection add again.",
      ),
      "surface-list",
    );
  }
  const resolution = resolveFiledRecord(listed.filed, recordId);
  switch (resolution.kind) {
    case "one":
      return null;
    case "none":
      return preconditionRefusal(
        captureRefusalLine(
          `Record "${recordId}" is not a filed record in an enabled family.`,
          "check --record or file the note in an enabled family, then run reflection add again.",
        ),
        "record-not-filed",
      );
    case "shared":
      return preconditionRefusal(
        captureRefusalLine(
          `Record "${recordId}" matches more than one filed note.`,
          "resolve the duplicate record ID in the wiki, then run reflection add again.",
        ),
        "record-shared",
      );
    case "refused":
      return preconditionRefusal(
        captureRefusalLine(
          stripRepairSuffix(surfaceRefusalMessage(resolution.fault)),
          "fix the record note problem named above, then run reflection add again.",
        ),
        "record-refused",
      );
    default: {
      const unhandled: never = resolution;
      return unhandled;
    }
  }
}

async function runReflectionAdd(input: {
  readonly cli: string;
  readonly identity: string;
  readonly wikiRoot: string;
  readonly recordId: string;
  readonly textFile: string;
  readonly refersToRaw: string | undefined;
  readonly options: ReflectionAddOptions;
  readonly stateContext: StateCapability<typeof reflectionWriteEffect>;
  readonly surface: ReturnType<NoteSurfaceFactory>;
}): Promise<CaptureCommandOutcome> {
  const { options } = input;
  const folders = wikiStateFolders(input.cli, options.environment, {
    wikiRoot: input.wikiRoot,
    ...(options.suite === undefined ? {} : { suite: options.suite }),
  });
  if (!folders.resolved) {
    return preconditionRefusal(folders.message, null);
  }
  const configOutcome = resolveCaptureConfig(options);
  if (!configOutcome.ok) return configOutcome.refusal;
  const { reflectionSource, reflectionKind, sourceDeclaration, maxCharacters } =
    configOutcome.config;
  const recordRefusal = await verifyFiledRecord(input.surface, input.recordId);
  if (recordRefusal !== null) return recordRefusal;
  const textOutcome = readReflectionText(input.textFile, maxCharacters);
  if (!textOutcome.ok) {
    return preconditionRefusal(textOutcome.message, textOutcome.reason);
  }
  const parsedRefersTo =
    input.refersToRaw === undefined
      ? undefined
      : parseRefersToOption(input.refersToRaw);
  if (parsedRefersTo !== undefined && !parsedRefersTo.ok) {
    return preconditionRefusal(parsedRefersTo.message, "refers-to-invalid");
  }
  const refersTo = parsedRefersTo?.span;
  const clockOutcome = options.calendar.read();
  if (!clockOutcome.ok) {
    return preconditionRefusal(
      captureRefusalLine(
        stripRepairSuffix(clockOutcome.message),
        "provide a valid clock reading, then run reflection add again.",
      ),
      "clock-invalid",
    );
  }
  const nowIso = clockOutcome.instant.toISOString();
  const todayLocalDate = localDayOf(
    clockOutcome.instant,
    options.calendar.timeZone,
  );
  const captureId = captureIdFor({
    recordId: input.recordId,
    trimmedText: textOutcome.trimmedText,
    refersTo,
    todayLocalDate,
  });
  const locator = buildCaptureLocator({
    reflectionSource,
    sourceDeclaration,
    captureId,
  });
  const selected = selectItemStore(input.wikiRoot, folders.itemStore);
  if (!selected.ok) {
    return preconditionRefusal(
      captureRefusalLine(
        stripRepairSuffix(selected.message),
        "fix the item store identity problem named above, then run reflection add again.",
      ),
      "store-selection",
    );
  }
  const recordTitle = await resolveRecordTitle(
    input.surface,
    input.recordId,
    options.relationship.sectionHeading,
  );
  const scopeKey = createHash("sha256")
    .update(selected.selection.path)
    .digest("hex");
  const { outcome, written } = await options.runPreparedBatchPush({
    state: options.state,
    stateContext: input.stateContext,
    identity: input.identity,
    resources: [{ resource: "reflection-capture", key: scopeKey }],
    facts: { wikiRoot: input.wikiRoot },
    source: {
      kind: "open-store",
      selection: selected.selection,
      prepareInOpenStore: (openedStore) =>
        prepareCaptureInOpenStore({
          openedStore,
          selection: selected.selection,
          declarations: options.declarations,
          reflectionSource,
          reflectionKind,
          recordId: input.recordId,
          captureId,
          locator,
          text: textOutcome.trimmedText,
          nowIso,
          ...(refersTo === undefined ? {} : { refersTo }),
        }),
    },
  });
  return buildCaptureOutcome({
    outcome,
    written,
    locator,
    recordTitle,
    todayLocalDate,
    ...(refersTo === undefined ? {} : { refersTo }),
  });
}

export function reflectionAddFor<const Cli extends string>(
  cli: Cli,
  options: ReflectionAddOptions,
) {
  const identity: `${Cli}.reflection.add` = `${cli}.reflection.add`;
  return changing({
    identity,
    route: ["reflection", "add"],
    summary:
      "Capture one reflection for a filed record into the wiki's item store.",
    group: "Relationships" satisfies WikiHelpGroup,
    input: {
      ...noInput,
      options: [
        wikiOption,
        recordOption,
        textFileOption,
        refersToOption,
        unattendedOption,
      ],
    },
    capabilities: { diagnostics: true },
    effectClass: "external",
    effects: [reflectionWriteEffect],
    ifNoResult: options.state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_INGESTION_HELD",
    unresolvedCaseCause: "DOMAIN_INGESTION_UNRESOLVED",
    stations: reflectionAddStationsFor(cli, identity),
    plain: reflectionAddPlainLines,
    run: async (parsed, context) => {
      const refusal = reflectionAddOwnerRequired(identity, parsed, options);
      if (refusal !== null) return context.result(...refusal);
      const surface = options.noteSurface({
        wikiRoot: resolve(parsed["--wiki"]),
        families: options.declarations.families,
      });
      const rootOutcome = await withWikiRoot<CaptureCommandOutcome>(
        parsed["--wiki"],
        (wikiRoot) =>
          runReflectionAdd({
            cli,
            identity,
            wikiRoot,
            recordId: parsed["--record"],
            textFile: parsed["--text-file"],
            refersToRaw: parsed["--refers-to"],
            options,
            stateContext: context.state,
            surface,
          }),
        surface.profile,
      );
      if (!rootOutcome.ok) {
        context.diagnostics.record(
          "relationship.reflection.refused",
          { reason: "wiki-root" },
          "info",
        );
        return context.result(preconditionUnmet(identity), {
          ...rootOutcome.refusal,
          message: captureRefusalLine(
            stripRepairSuffix(rootOutcome.refusal.message),
            "pass --wiki a folder that holds a wiki/ folder, then run reflection add again.",
          ),
        });
      }
      const outcome = rootOutcome.value;
      if (outcome.kind === "completed") {
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
          },
          {
            message: outcome.message,
            data: outcome.data,
            transaction: outcome.transaction,
          },
        );
      }
      if (outcome.kind === "unconfirmed") {
        context.diagnostics.record(
          "relationship.reflection.refused",
          { reason: outcome.diagnosticReason },
          "info",
        );
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
          },
          {
            message: outcome.message,
            data: null,
            transaction: outcome.transaction,
          },
        );
      }
      if (outcome.diagnosticReason !== null) {
        context.diagnostics.record(
          "relationship.reflection.refused",
          { reason: outcome.diagnosticReason },
          "info",
        );
      }
      return context.result(
        { commandIdentity: identity, causeCode: outcome.causeCode },
        { message: outcome.message, data: outcome.data, effects: noEffects },
      );
    },
  });
}
