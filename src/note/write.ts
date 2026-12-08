import { join, resolve } from "node:path";
import type {
  DiagnosticsCapability,
  StateCapability,
  commonCauses,
} from "agent-cli-kernel";
import type { stateAddon } from "agent-cli-kernel/addons/state";
import type { FamilyTable } from "../family-table/rules.ts";
import type {
  NoteSurfaceFactory,
  RecordId,
  SurfaceFault,
} from "../note-surface/rules.ts";
import type { WikiCalendar } from "../shared/calendar/rules.ts";
import { savedNameFor } from "../shared/note-surface.ts";
import { surfaceProfileFor } from "../shared/surface-profile.ts";
import type { SurfaceRootProfile } from "../shared/surface-profile.ts";
import {
  noEffects,
  refused,
  stringOption,
  withWikiRoot,
} from "../shared/wiki-command.ts";
import { WikiReadRefusal } from "../shared/wiki-read.ts";
import {
  WikiWriteRefusal,
  checkRootedWritePath,
  hasRootedBytes,
  hasRootedEntry,
} from "../shared/wiki-write.ts";
import type { WikiWriteSeam } from "../shared/wiki-write.ts";
import { noteWriteDiagnosticsFor } from "./write-diagnostics.ts";

type NoteWriteStateHandle = Pick<
  ReturnType<typeof stateAddon>,
  "descriptor" | "transaction" | "report" | "history"
>;

type RecordIdCheckOutcome =
  | { readonly kind: "free" }
  | { readonly kind: "held"; readonly path: string }
  | { readonly kind: "shared" }
  | {
      readonly kind: "refused";
      readonly fault:
        | SurfaceFault
        | { readonly kind: "invalid-record-id"; readonly repair: string };
    };

export type NoteWriteOptions = {
  readonly state: NoteWriteStateHandle;
  readonly calendar: WikiCalendar;
  readonly noteSurface: NoteSurfaceFactory;
  readonly checkRecordId: (input: {
    readonly wikiRoot: string;
    readonly recordId: RecordId;
    readonly noteSurface: NoteSurfaceFactory;
    readonly signal?: AbortSignal;
  }) => Promise<RecordIdCheckOutcome>;
  readonly checkSharedNoteName: (input: {
    readonly wikiRoot: string;
    readonly table: FamilyTable;
    readonly plannedPath: string;
  }) => string | null;
  readonly fileSeam?: WikiWriteSeam;
};

type NoteWriteRoute = "note create" | "note file";

export type NoteWritePrepareOutcome<Plan> =
  | {
      readonly kind: "ready";
      readonly wikiRoot: string;
      readonly plan: Plan;
    }
  | { readonly kind: "precondition"; readonly message: string };

export const familyOption = stringOption(
  "--family",
  "Defined family name from family-table.json.",
  true,
  128,
);

export const variantOption = stringOption(
  "--variant",
  "Variant name for a family that declares variants.",
  false,
  128,
);

export function existingPathRefusal(
  path: string,
  route: NoteWriteRoute,
  titleRepair: string,
): string {
  return `Note already exists at ${path}. Repair: edit the existing note or ${titleRepair} and run ${route} again.`;
}

export function unknownPathRefusal(
  path: string,
  route: NoteWriteRoute,
): string {
  return `Cannot verify whether ${path} already exists. Repair: check permissions and path layout under the wiki root, then run ${route} again.`;
}

function sharedNoteNameRefusal(
  plannedPath: string,
  existingPath: string,
  route: NoteWriteRoute,
  repairChoice: string,
): string {
  const slash = plannedPath.lastIndexOf("/");
  const fileName = slash === -1 ? plannedPath : plannedPath.slice(slash + 1);
  return `Note name "${fileName}" is already used by ${existingPath}. Repair: ${repairChoice} and run ${route} again.`;
}

function nonFileSurfaceRefusal(
  profile: SurfaceRootProfile,
  route: NoteWriteRoute,
): string | null {
  switch (profile.notes) {
    case "files":
      return null;
    case "remote": {
      const directAction =
        route === "note create" ? "create the record" : "file the record";
      return `${route} writes local note files and cannot run on the "${profile.surface}" surface, whose notes are not files. Repair: Run ${route} on a wiki whose note surface stores notes as files, or ${directAction} directly on "${profile.surface}".`;
    }
    default: {
      const unhandled: never = profile.notes;
      return unhandled;
    }
  }
}

export function withRepair(message: string, fallback: string): string {
  return message.includes("Repair:")
    ? message
    : `${message} Repair: ${fallback}`;
}

async function checkPlannedRecordId(input: {
  readonly wikiRoot: string;
  readonly recordId: RecordId | undefined;
  readonly targetPath: string;
  readonly plannedBytes: Uint8Array;
  readonly options: NoteWriteOptions;
  readonly route: NoteWriteRoute;
  readonly titleRepair: string;
}): Promise<string | null> {
  if (input.recordId === undefined) return null;
  const idCheck = await input.options.checkRecordId({
    wikiRoot: input.wikiRoot,
    recordId: input.recordId,
    noteSurface: input.options.noteSurface,
  });
  if (
    idCheck.kind === "held" &&
    (idCheck.path !== input.targetPath ||
      !hasRootedBytes(input.wikiRoot, input.targetPath, input.plannedBytes))
  ) {
    return `Record ID "${input.recordId}" is already held by ${idCheck.path}. Repair: edit ${idCheck.path} or ${input.titleRepair} and run ${input.route} again.`;
  }
  if (idCheck.kind === "shared") {
    return `Record ID "${input.recordId}" is already held by multiple notes. Repair: resolve the duplicate record_id in the wiki or ${input.titleRepair} and run ${input.route} again.`;
  }
  if (idCheck.kind === "refused") {
    return withRepair(
      idCheck.fault.repair,
      `check the wiki and run ${input.route} again.`,
    );
  }
  return null;
}

function checkTargetWritePath(input: {
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly targetPath: string;
  readonly plannedBytes: Uint8Array;
  readonly options: NoteWriteOptions;
  readonly route: NoteWriteRoute;
  readonly titleRepair: string;
  readonly sharedNameRepair: (existingPath: string) => string;
}): string | null {
  try {
    checkRootedWritePath(
      input.wikiRoot,
      input.targetPath,
      savedNameFor(input.targetPath, "preflight"),
    );
    const entryState = hasRootedEntry(input.wikiRoot, input.targetPath);
    if (entryState === null) {
      return unknownPathRefusal(input.targetPath, input.route);
    }
    if (
      entryState !== false &&
      !hasRootedBytes(input.wikiRoot, input.targetPath, input.plannedBytes)
    ) {
      return existingPathRefusal(
        input.targetPath,
        input.route,
        input.titleRepair,
      );
    }
    const sharedPath = input.options.checkSharedNoteName({
      wikiRoot: input.wikiRoot,
      table: input.table,
      plannedPath: input.targetPath,
    });
    if (sharedPath !== null) {
      return sharedNoteNameRefusal(
        input.targetPath,
        sharedPath,
        input.route,
        input.sharedNameRepair(sharedPath),
      );
    }
  } catch (error) {
    if (error instanceof WikiWriteRefusal || error instanceof WikiReadRefusal) {
      return withRepair(
        error.message,
        `replace any symbolic link or invalid path under the wiki root and run ${input.route} again.`,
      );
    }
    throw error;
  }
  return null;
}

export async function checkNoteWritePlan<
  Plan extends {
    readonly path: string;
    readonly recordId?: RecordId;
    readonly content: string;
  },
>(input: {
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly planned:
    | { readonly ok: true; readonly plan: Plan }
    | { readonly ok: false; readonly message: string };
  readonly options: NoteWriteOptions;
  readonly route: NoteWriteRoute;
  readonly titleRepair: string;
  readonly sharedNameRepair: (existingPath: string) => string;
}): Promise<NoteWritePrepareOutcome<Plan>> {
  if (!input.planned.ok) {
    return { kind: "precondition", message: input.planned.message };
  }
  const { plan } = input.planned;
  const plannedBytes = Buffer.from(plan.content, "utf8");
  const recordIdRefusal = await checkPlannedRecordId({
    wikiRoot: input.wikiRoot,
    recordId: plan.recordId,
    targetPath: plan.path,
    plannedBytes,
    options: input.options,
    route: input.route,
    titleRepair: input.titleRepair,
  });
  if (recordIdRefusal !== null) {
    return { kind: "precondition", message: recordIdRefusal };
  }
  const targetRefusal = checkTargetWritePath({
    wikiRoot: input.wikiRoot,
    table: input.table,
    targetPath: plan.path,
    plannedBytes,
    options: input.options,
    route: input.route,
    titleRepair: input.titleRepair,
    sharedNameRepair: input.sharedNameRepair,
  });
  if (targetRefusal !== null) {
    return { kind: "precondition", message: targetRefusal };
  }
  return { kind: "ready", wikiRoot: input.wikiRoot, plan };
}

export type NoteWriteRefusalKind = "held" | "unresolved" | "unavailable";

function noteWriteRefusalKind(kind: string): NoteWriteRefusalKind {
  if (kind === "held-lock" || kind === "busy") return "held";
  if (kind === "unresolved-case") return "unresolved";
  return "unavailable";
}

function noteWriteRefusalText(input: {
  readonly kind: NoteWriteRefusalKind;
  readonly reason: string;
  readonly path: string;
  readonly route: NoteWriteRoute;
  readonly label: string;
}): string {
  switch (input.kind) {
    case "unresolved":
      return `${input.label} refused (${input.reason}) for ${input.path}. Repair: run state report to see the note path and operation id, then check ${input.path} on disk by hand. That note stays blocked until a qualified close exists.`;
    case "held":
      return `${input.label} refused (${input.reason}) for ${input.path}. Repair: wait for the running write to finish, or run state report to inspect it.`;
    case "unavailable":
      return `${input.label} refused (${input.reason}) for ${input.path}. Repair: inspect the state folder and note surface, then run ${input.route} again.`;
    default: {
      const unhandled: never = input.kind;
      return unhandled;
    }
  }
}

export function noteWriteRefusalBody(message: string) {
  return { message, data: null, effects: noEffects } as const;
}

export function noteWriteReplyData(
  status: string,
  plan: {
    readonly family: string;
    readonly variant?: string;
    readonly title: string;
    readonly sourcePath?: string;
    readonly path: string;
    readonly recordId?: RecordId;
  },
): Readonly<Record<string, string>> {
  return {
    status,
    family: plan.family,
    ...(plan.variant === undefined ? {} : { variant: plan.variant }),
    title: plan.title,
    ...(plan.sourcePath === undefined ? {} : { sourcePath: plan.sourcePath }),
    path: plan.path,
    ...(plan.recordId === undefined ? {} : { recordId: plan.recordId }),
  };
}

export async function runNoteWriteStep<Effect extends string>(input: {
  readonly identity: string;
  readonly effect: Effect;
  readonly stateContext: StateCapability<Effect>;
  readonly wikiRoot: string;
  readonly resourcePaths: readonly string[];
  readonly options: NoteWriteOptions;
  readonly work: (
    holder: { preconditionMessage: string | null; written: boolean },
    record: (
      operation: () => Promise<void>,
      readBack: () => Promise<boolean>,
    ) => Promise<void>,
    operationId: string,
  ) => Promise<void>;
}) {
  const holder: { preconditionMessage: string | null; written: boolean } = {
    preconditionMessage: null,
    written: false,
  };
  const txOutcome = await input.options.state.transaction(
    input.stateContext,
    {
      command: input.identity,
      scope: {
        resources: input.resourcePaths.map((relativePath) => ({
          resource: "note",
          path: join(input.wikiRoot, relativePath),
        })),
      },
      supersedeUnresolved: true,
    },
    (transaction, published) =>
      input.work(
        holder,
        (operation, readBack) =>
          transaction.record(input.effect, operation, readBack),
        published.operationId,
      ),
  );
  return { txOutcome, holder };
}

type NoteWriteTransactionProof = {
  readonly transactionState: string;
};

type NoteWriteTransactionRun =
  | { readonly kind: "ran"; readonly proof: NoteWriteTransactionProof }
  | { readonly kind: string };

export async function runNoteWriteCommand<
  Plan extends {
    readonly path: string;
    readonly family: string;
    readonly variant?: string;
    readonly recordId?: RecordId;
  },
  Proof extends NoteWriteTransactionProof,
  Reply,
>(input: {
  readonly wiki: string;
  readonly route: NoteWriteRoute;
  readonly label: string;
  readonly options: NoteWriteOptions;
  readonly diagnostics: DiagnosticsCapability;
  readonly blockedCauseCode: (kind: NoteWriteRefusalKind) => string;
  readonly unconfirmedCauseCode: string;
  readonly prepare: (
    wikiRoot: string,
  ) => Promise<NoteWritePrepareOutcome<Plan>>;
  readonly execute: (
    wikiRoot: string,
    plan: NoInfer<Plan>,
  ) => Promise<{
    readonly txOutcome:
      | { readonly kind: "ran"; readonly proof: Proof }
      | Exclude<NoteWriteTransactionRun, { readonly kind: "ran" }>;
    readonly holder: {
      readonly preconditionMessage: string | null;
      readonly written: boolean;
    };
  }>;
  readonly onPrecondition: (refusal: ReturnType<typeof refused>) => Reply;
  readonly onBlocked: (
    refusalKind: NoteWriteRefusalKind,
    message: string,
  ) => Reply;
  readonly onUnconfirmed: (plan: NoInfer<Plan>, proof: NoInfer<Proof>) => Reply;
  readonly onCompleted: (plan: NoInfer<Plan>, proof: NoInfer<Proof>) => Reply;
}): Promise<Reply> {
  const preconditionCode =
    "DOMAIN_PRECONDITION_UNMET" satisfies keyof typeof commonCauses;
  const diag = noteWriteDiagnosticsFor(input.diagnostics, input.route);
  try {
    const profile = surfaceProfileFor(
      input.options.noteSurface,
      resolve(input.wiki),
    );
    const surfaceRefusal = nonFileSurfaceRefusal(profile, input.route);
    if (surfaceRefusal !== null) {
      diag.refused(preconditionCode, "non-file-surface");
      return input.onPrecondition(refused(surfaceRefusal));
    }
    const rootOutcome = await withWikiRoot(input.wiki, input.prepare, profile);
    if (!rootOutcome.ok) {
      diag.refused(preconditionCode, "wiki-root");
      return input.onPrecondition(rootOutcome.refusal);
    }
    if (rootOutcome.value.kind !== "ready") {
      diag.refused(preconditionCode, "precondition");
      return input.onPrecondition(refused(rootOutcome.value.message));
    }
    const prepared = rootOutcome.value;
    const { txOutcome, holder } = await input.execute(
      prepared.wikiRoot,
      prepared.plan,
    );
    if (txOutcome.kind !== "ran" || !("proof" in txOutcome)) {
      const refusalKind = noteWriteRefusalKind(txOutcome.kind);
      diag.refused(input.blockedCauseCode(refusalKind), refusalKind);
      return input.onBlocked(
        refusalKind,
        noteWriteRefusalText({
          kind: refusalKind,
          reason: txOutcome.kind,
          path: prepared.plan.path,
          route: input.route,
          label: input.label,
        }),
      );
    }
    if (txOutcome.proof.transactionState === "unchanged") {
      if (holder.preconditionMessage !== null) {
        diag.refused(preconditionCode, "transaction-precondition");
        return input.onPrecondition(refused(holder.preconditionMessage));
      }
      diag.refused(
        input.blockedCauseCode("unavailable"),
        "stopped-before-write",
      );
      return input.onBlocked(
        "unavailable",
        `${input.label} stopped before writing the file. Repair: check the state folder and run ${input.route} again.`,
      );
    }
    if (txOutcome.proof.transactionState !== "completed" || !holder.written) {
      diag.unconfirmed(
        input.unconfirmedCauseCode,
        prepared.plan,
        txOutcome.proof.transactionState,
      );
      return input.onUnconfirmed(prepared.plan, txOutcome.proof);
    }
    diag.completed(prepared.plan);
    return input.onCompleted(prepared.plan, txOutcome.proof);
  } catch (error) {
    diag.failed(error);
    throw error;
  }
}
