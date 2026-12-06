import { join, resolve } from "node:path";
import { changing, commonCauses } from "agent-cli-kernel";
import type { StateCapability } from "agent-cli-kernel";
import type { stateAddon } from "agent-cli-kernel/addons/state";
import type {
  NoteSurfaceFactory,
  RecordId,
  SurfaceFault,
} from "../note-surface/rules.ts";
import { readClock } from "../shared/clock/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import { savedNameFor } from "../shared/note-surface.ts";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import {
  noInput,
  preconditionUnmet,
  refused,
  stringOption,
  wikiOption,
  withWikiRoot,
} from "../shared/wiki-command.ts";
import {
  WikiWriteRefusal,
  checkRootedWritePath,
  hasRootedBytes,
  hasRootedEntry,
  writeRootedBytes,
} from "../shared/wiki-write.ts";
import type { WikiWriteSeam } from "../shared/wiki-write.ts";
import { noteCreatePlainLines, planNoteCreate } from "./create/rules.ts";
import type { NoteCreatePlan } from "./create/rules.ts";
import { noteCreateStations } from "./create/stations.ts";

type NoteCreateStateHandle = Pick<
  ReturnType<typeof stateAddon>,
  "descriptor" | "transaction" | "report" | "history"
>;

type RecordIdCheckResult =
  | { readonly kind: "free" }
  | { readonly kind: "held"; readonly path: string }
  | { readonly kind: "shared" }
  | {
      readonly kind: "refused";
      readonly fault:
        | SurfaceFault
        | { readonly kind: "invalid-record-id"; readonly repair: string };
    };

type NoteCreateOptions = {
  readonly state: NoteCreateStateHandle;
  readonly clock?: () => Date;
  readonly noteSurface: NoteSurfaceFactory;
  readonly checkRecordId: (input: {
    readonly wikiRoot: string;
    readonly recordId: RecordId;
    readonly noteSurface: NoteSurfaceFactory;
    readonly signal?: AbortSignal;
  }) => Promise<RecordIdCheckResult>;
  readonly fileSeam?: WikiWriteSeam;
};

const nothingChanged = {
  completed: [],
  remaining: [],
  uncertain: [],
  inventoryComplete: true,
} as const;

const writeEffect = "note.create";

const familyOption = stringOption(
  "--family",
  "Defined family name from family-table.json.",
  true,
  128,
);

const variantOption = stringOption(
  "--variant",
  "Variant name for a family that declares variants.",
  false,
  128,
);

const titleOption = stringOption(
  "--title",
  "Record title used to fill the template, form the file name and derive record_id.",
  true,
  512,
);

type PrepareOutcome =
  | {
      readonly kind: "ready";
      readonly wikiRoot: string;
      readonly plan: NoteCreatePlan;
    }
  | { readonly kind: "precondition"; readonly message: string };

function existingPathRefusal(path: string): string {
  return `Note already exists at ${path}. Repair: edit the existing note or pass a different --title and run note create again.`;
}

function withRepair(message: string, fallback: string): string {
  return message.includes("Repair:")
    ? message
    : `${message} Repair: ${fallback}`;
}

async function prepareNoteCreate(
  wikiRoot: string,
  parsed: {
    readonly "--family": string;
    readonly "--variant"?: string;
    readonly "--title": string;
  },
  options: NoteCreateOptions,
): Promise<PrepareOutcome> {
  const loaded = readFamilyTable(wikiRoot);
  if (!loaded.ok) {
    return {
      kind: "precondition",
      message: `${loaded.path}: ${loaded.detail} Repair: create or correct ${loaded.path} and run note create again.`,
    };
  }
  const clockOutcome = readClock(options.clock, "family.clock");
  if (!clockOutcome.ok) {
    return { kind: "precondition", message: clockOutcome.message };
  }
  const planned = planNoteCreate(loaded.table, {
    family: parsed["--family"],
    ...(parsed["--variant"] === undefined
      ? {}
      : { variant: parsed["--variant"] }),
    title: parsed["--title"],
    date: clockOutcome.now.toISOString().slice(0, 10),
  });
  if (!planned.ok) {
    return { kind: "precondition", message: planned.message };
  }
  const { plan } = planned;
  if (plan.recordId !== undefined) {
    const idCheck = await options.checkRecordId({
      wikiRoot,
      recordId: plan.recordId,
      noteSurface: options.noteSurface,
    });
    if (idCheck.kind === "held") {
      return {
        kind: "precondition",
        message: `Record ID "${plan.recordId}" is already held by ${idCheck.path}. Repair: edit ${idCheck.path} or pass a different --title and run note create again.`,
      };
    }
    if (idCheck.kind === "shared") {
      return {
        kind: "precondition",
        message: `Record ID "${plan.recordId}" is already held by multiple notes. Repair: resolve the duplicate record_id in the wiki or pass a different --title and run note create again.`,
      };
    }
    if (idCheck.kind === "refused") {
      return {
        kind: "precondition",
        message: withRepair(
          idCheck.fault.repair,
          "check the wiki and run note create again.",
        ),
      };
    }
  }
  try {
    if (hasRootedEntry(wikiRoot, plan.path)) {
      return {
        kind: "precondition",
        message: existingPathRefusal(plan.path),
      };
    }
    checkRootedWritePath(
      wikiRoot,
      plan.path,
      savedNameFor(plan.path, "preflight"),
    );
  } catch (error) {
    if (error instanceof WikiWriteRefusal) {
      return {
        kind: "precondition",
        message: withRepair(
          error.message,
          "replace any symbolic link or invalid path under the wiki root and run note create again.",
        ),
      };
    }
    throw error;
  }
  return { kind: "ready", wikiRoot, plan };
}

function nonRanCauseCode(
  kind: string,
):
  | "DOMAIN_NOTE_CREATE_HELD"
  | "DOMAIN_NOTE_CREATE_UNRESOLVED"
  | "DOMAIN_NOTE_CREATE_UNAVAILABLE" {
  if (kind === "held-lock" || kind === "busy") return "DOMAIN_NOTE_CREATE_HELD";
  if (kind === "unresolved-case") return "DOMAIN_NOTE_CREATE_UNRESOLVED";
  return "DOMAIN_NOTE_CREATE_UNAVAILABLE";
}

type WriteHolder = {
  preconditionMessage: string | null;
  written: boolean;
};

async function runCreateTransaction(
  identity: string,
  stateContext: StateCapability<typeof writeEffect>,
  wikiRoot: string,
  plan: NoteCreatePlan,
  options: NoteCreateOptions,
) {
  const holder: WriteHolder = { preconditionMessage: null, written: false };
  const bytes = Buffer.from(plan.content, "utf8");
  const txOutcome = await options.state.transaction(
    stateContext,
    {
      command: identity,
      scope: {
        resources: [
          { resource: "wiki", path: wikiRoot },
          { resource: "note", path: join(wikiRoot, plan.path) },
        ],
      },
      supersedeUnresolved: true,
    },
    async (transaction, published) => {
      if (hasRootedEntry(wikiRoot, plan.path)) {
        holder.preconditionMessage = existingPathRefusal(plan.path);
        return;
      }
      const tempRelativePath = savedNameFor(plan.path, published.operationId);
      await transaction.record(
        writeEffect,
        () => {
          writeRootedBytes(wikiRoot, plan.path, bytes, {
            tempRelativePath,
            createParents: true,
            ...(options.fileSeam === undefined
              ? {}
              : { fileSeam: options.fileSeam }),
          });
          holder.written = true;
          return Promise.resolve();
        },
        () =>
          Promise.resolve(
            holder.written && hasRootedBytes(wikiRoot, plan.path, bytes),
          ),
      );
    },
  );
  return { txOutcome, holder };
}

export function noteCreateFor<const Cli extends string>(
  cli: Cli,
  options: NoteCreateOptions,
) {
  const identity: `${Cli}.note.create` = `${cli}.note.create`;

  return changing({
    identity,
    route: ["note", "create"],
    summary:
      "Create a new record from its family template at its expected path.",
    input: {
      ...noInput,
      options: [wikiOption, familyOption, variantOption, titleOption],
    },
    capabilities: {},
    effectClass: "repository-local",
    effects: [writeEffect],
    ifNoResult: options.state.descriptor.ifNoResult,
    heldLockCause: "DOMAIN_NOTE_CREATE_HELD",
    unresolvedCaseCause: "DOMAIN_NOTE_CREATE_UNRESOLVED",
    stations: noteCreateStations(cli, identity),
    plain: noteCreatePlainLines,
    run: async (parsed, context) => {
      const profile = surfaceProfileFor(
        options.noteSurface,
        resolve(parsed["--wiki"]),
      );
      const rootOutcome = await withWikiRoot(
        parsed["--wiki"],
        (wikiRoot) => prepareNoteCreate(wikiRoot, parsed, options),
        profile,
      );
      if (!rootOutcome.ok) {
        return context.result(preconditionUnmet(identity), rootOutcome.refusal);
      }
      if (rootOutcome.value.kind !== "ready") {
        return context.result(
          preconditionUnmet(identity),
          refused(rootOutcome.value.message),
        );
      }
      const prepared = rootOutcome.value;
      const { txOutcome, holder } = await runCreateTransaction(
        identity,
        context.state,
        prepared.wikiRoot,
        prepared.plan,
        options,
      );
      if (txOutcome.kind !== "ran") {
        const causeCode = nonRanCauseCode(txOutcome.kind);
        return context.result(
          { commandIdentity: identity, causeCode },
          {
            message: `Note create refused (${txOutcome.kind}). Repair: run state report and retry.`,
            data: null,
            effects: nothingChanged,
          },
        );
      }
      if (txOutcome.proof.transactionState === "unchanged") {
        if (holder.preconditionMessage !== null) {
          return context.result(preconditionUnmet(identity), {
            message: holder.preconditionMessage,
            data: null,
            effects: nothingChanged,
          });
        }
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_NOTE_CREATE_UNAVAILABLE",
          },
          {
            message:
              "Note create stopped before writing the file. Repair: check the state folder and run note create again.",
            data: null,
            effects: nothingChanged,
          },
        );
      }
      if (txOutcome.proof.transactionState !== "completed" || !holder.written) {
        return context.result(
          {
            commandIdentity: identity,
            causeCode: "DOMAIN_NOTE_CREATE_UNCONFIRMED",
          },
          {
            message: `Note create started for ${prepared.plan.path} and did not confirm. Repair: run state report, inspect ${prepared.plan.path}, and run note create again if the note is absent.`,
            data: null,
            transaction: txOutcome.proof,
          },
        );
      }
      return context.result(
        {
          commandIdentity: identity,
          causeCode: "SUCCESS_COMPLETED" satisfies keyof typeof commonCauses,
        },
        {
          message: `Created ${prepared.plan.path} for family "${prepared.plan.family}".`,
          data: {
            status: "created",
            family: prepared.plan.family,
            ...(prepared.plan.variant === undefined
              ? {}
              : { variant: prepared.plan.variant }),
            title: prepared.plan.title,
            path: prepared.plan.path,
            ...(prepared.plan.recordId === undefined
              ? {}
              : { recordId: prepared.plan.recordId }),
          },
          transaction: txOutcome.proof,
        },
      );
    },
  });
}
