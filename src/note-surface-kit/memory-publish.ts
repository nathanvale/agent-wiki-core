import {
  cloneHeaderFields,
  headerFieldsEqual,
} from "../note-contract/header-values/rules.ts";
import type {
  BlockKey,
  NoteRead,
  PublishOutcome,
  PublishRun,
  SectionEditEntry,
  SectionHeading,
} from "../note-surface/rules.ts";
import {
  appearancesEqual,
  cloneStoredBlock,
  getOrCreateSection,
  memoryFaultPoints,
} from "./memory-helpers.ts";
import type {
  PreparedPlan,
  StoredBlock,
  StoredRecord,
} from "./memory-helpers.ts";

export type PublishPointHook = {
  readonly point: string;
  readonly action: () => void;
};

function commandRouteLabel(commandIdentity: string): string {
  const parts = commandIdentity.split(".");
  return parts.length > 1 ? parts.slice(1).join(" ") : commandIdentity;
}

function unconfirmedChangedRepair(commandIdentity: string): string {
  const route = commandRouteLabel(commandIdentity);
  return `Note changed before write; run \`${route}\` again to settle or retry.`;
}

function parseJsonObject(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return Object.fromEntries(Object.entries(parsed));
    }
  } catch {
    return null;
  }
  return null;
}

function isAtomicAlreadyWritten(
  resume: string | null,
  intentKey: string,
): boolean {
  const parsed = parseJsonObject(resume);
  return (
    parsed !== null &&
    parsed["intentKey"] === intentKey &&
    parsed["stage"] === "written"
  );
}

type StepResumeState = {
  readonly completedBlocks: number;
  readonly headerWritten: boolean;
  readonly revisionNumber: number | null;
};

function parseStepResume(
  resume: string | null,
  intentKey: string,
): StepResumeState {
  const parsed = parseJsonObject(resume);
  if (parsed === null || parsed["intentKey"] !== intentKey) {
    return { completedBlocks: 0, headerWritten: false, revisionNumber: null };
  }
  const rawCompleted = parsed["completedBlocks"];
  const completedBlocks =
    typeof rawCompleted === "number" &&
    Number.isInteger(rawCompleted) &&
    rawCompleted >= 0
      ? rawCompleted
      : 0;
  const headerWritten = parsed["headerWritten"] === true;
  const rawRevision = parsed["revisionNumber"];
  const revisionNumber =
    typeof rawRevision === "number" &&
    Number.isInteger(rawRevision) &&
    rawRevision >= 0
      ? rawRevision
      : null;
  return { completedBlocks, headerWritten, revisionNumber };
}

function blockMatchesBase(
  currentBlocks: readonly StoredBlock[],
  baseBlocks: readonly StoredBlock[],
  key: BlockKey,
): boolean {
  const current = currentBlocks.find((block) => block.key === key);
  const base = baseBlocks.find((block) => block.key === key);
  if (current === undefined && base === undefined) return true;
  if (current === undefined || base === undefined) return false;
  return (
    current.plain === base.plain &&
    appearancesEqual(current.appearance, base.appearance)
  );
}

function runHookIfPoint(hook: PublishPointHook | null, point: string): void {
  if (hook !== null && hook.point === point) {
    hook.action();
  }
}

export type PublishCallbacks = {
  readonly buildTargetBlocks: (
    record: StoredRecord,
    section: SectionHeading,
    edit: readonly SectionEditEntry[],
  ) => StoredBlock[];
  readonly buildNoteRead: (
    record: StoredRecord,
    section: SectionHeading,
  ) => NoteRead;
};

export async function publishAtomic(
  record: StoredRecord,
  plan: PreparedPlan,
  run: PublishRun,
  fault: string | null,
  hook: PublishPointHook | null,
  callbacks: PublishCallbacks,
): Promise<PublishOutcome> {
  if (!isAtomicAlreadyWritten(run.resume, plan.intentKey)) {
    runHookIfPoint(hook, memoryFaultPoints.beforeWrite);
    if (fault === memoryFaultPoints.beforeWrite) {
      return {
        kind: "unconfirmed",
        repair: "Retry publish to apply the atomic section write.",
      };
    }
    if (
      record.revisionNumber !== plan.baseRevisionNumber ||
      !headerFieldsEqual(record.headerFields, plan.baseHeaderFields)
    ) {
      return {
        kind: "unconfirmed",
        repair: unconfirmedChangedRepair(run.commandIdentity),
      };
    }
    const targetBlocks = callbacks.buildTargetBlocks(
      record,
      plan.section,
      plan.edit,
    );
    const storedSection = getOrCreateSection(record, plan.section);
    storedSection.blocks = targetBlocks;
    record.headerFields = cloneHeaderFields(plan.targetHeaderFields);
    record.revisionNumber += 1;
    await run.checkpoint(
      JSON.stringify({ intentKey: plan.intentKey, stage: "written" }),
    );
    if (fault === memoryFaultPoints.afterWrite) {
      return {
        kind: "unconfirmed",
        repair: "Retry publish to confirm the atomic section write.",
      };
    }
  }
  return {
    kind: "written",
    after: callbacks.buildNoteRead(record, plan.section),
  };
}

type StepCursor = {
  completedBlocks: number;
  headerWritten: boolean;
  expectedRevisionNumber: number;
};

async function publishBlockSteps(
  record: StoredRecord,
  plan: PreparedPlan,
  run: PublishRun,
  fault: string | null,
  hook: PublishPointHook | null,
  targetBlocks: readonly StoredBlock[],
  cursor: StepCursor,
): Promise<PublishOutcome | null> {
  const storedSection = getOrCreateSection(record, plan.section);
  for (
    let index = cursor.completedBlocks;
    index < targetBlocks.length;
    index += 1
  ) {
    const stepBlock = targetBlocks[index];
    if (
      record.revisionNumber !== cursor.expectedRevisionNumber ||
      (stepBlock !== undefined &&
        !blockMatchesBase(storedSection.blocks, plan.baseBlocks, stepBlock.key))
    ) {
      return {
        kind: "unconfirmed",
        repair: unconfirmedChangedRepair(run.commandIdentity),
      };
    }
    const writtenPrefix = targetBlocks.slice(0, index + 1);
    const writtenKeys = new Set(writtenPrefix.map((block) => block.key));
    const remainingBase =
      index + 1 === targetBlocks.length
        ? []
        : plan.baseBlocks
            .filter((block) => !writtenKeys.has(block.key))
            .map((block) => cloneStoredBlock(block));
    storedSection.blocks = [...writtenPrefix, ...remainingBase];
    record.revisionNumber += 1;
    cursor.expectedRevisionNumber = record.revisionNumber;
    cursor.completedBlocks = index + 1;
    await run.checkpoint(
      JSON.stringify({
        intentKey: plan.intentKey,
        completedBlocks: cursor.completedBlocks,
        headerWritten: cursor.headerWritten,
        revisionNumber: record.revisionNumber,
      }),
    );
    runHookIfPoint(hook, memoryFaultPoints.afterBlock(index));
    if (fault === memoryFaultPoints.afterBlock(index)) {
      return {
        kind: "unconfirmed",
        repair: `Retry publish with saved step state after block ${String(index)}.`,
      };
    }
  }
  if (
    targetBlocks.length === 0 &&
    cursor.completedBlocks === 0 &&
    !cursor.headerWritten
  ) {
    if (record.revisionNumber !== cursor.expectedRevisionNumber) {
      return {
        kind: "unconfirmed",
        repair: unconfirmedChangedRepair(run.commandIdentity),
      };
    }
    storedSection.blocks = [];
    record.revisionNumber += 1;
    cursor.expectedRevisionNumber = record.revisionNumber;
    await run.checkpoint(
      JSON.stringify({
        intentKey: plan.intentKey,
        completedBlocks: 0,
        headerWritten: cursor.headerWritten,
        revisionNumber: record.revisionNumber,
      }),
    );
  }
  return null;
}

async function publishHeaderStep(
  record: StoredRecord,
  plan: PreparedPlan,
  run: PublishRun,
  fault: string | null,
  hook: PublishPointHook | null,
  cursor: StepCursor,
): Promise<PublishOutcome | null> {
  if (plan.headerFields.length === 0 || cursor.headerWritten) {
    return null;
  }
  if (
    record.revisionNumber !== cursor.expectedRevisionNumber ||
    !headerFieldsEqual(record.headerFields, plan.baseHeaderFields)
  ) {
    return {
      kind: "unconfirmed",
      repair: unconfirmedChangedRepair(run.commandIdentity),
    };
  }
  record.headerFields = cloneHeaderFields(plan.targetHeaderFields);
  record.revisionNumber += 1;
  cursor.headerWritten = true;
  await run.checkpoint(
    JSON.stringify({
      intentKey: plan.intentKey,
      completedBlocks: cursor.completedBlocks,
      headerWritten: cursor.headerWritten,
      revisionNumber: record.revisionNumber,
    }),
  );
  runHookIfPoint(hook, memoryFaultPoints.afterHeader);
  if (fault === memoryFaultPoints.afterHeader) {
    return {
      kind: "unconfirmed",
      repair: "Retry publish with saved step state after header write.",
    };
  }
  return null;
}

export async function publishRecoverableSteps(
  record: StoredRecord,
  plan: PreparedPlan,
  run: PublishRun,
  fault: string | null,
  hook: PublishPointHook | null,
  callbacks: PublishCallbacks,
): Promise<PublishOutcome> {
  const resumeState = parseStepResume(run.resume, plan.intentKey);
  const resumed = resumeState.completedBlocks > 0 || resumeState.headerWritten;
  const cursor: StepCursor = {
    completedBlocks: resumeState.completedBlocks,
    headerWritten: resumeState.headerWritten,
    expectedRevisionNumber:
      resumed && resumeState.revisionNumber !== null
        ? resumeState.revisionNumber
        : plan.baseRevisionNumber,
  };
  const targetBlocks = callbacks.buildTargetBlocks(
    record,
    plan.section,
    plan.edit,
  );

  if (!resumed) {
    runHookIfPoint(hook, memoryFaultPoints.beforeWrite);
    if (fault === memoryFaultPoints.beforeWrite) {
      return {
        kind: "unconfirmed",
        repair: "Retry publish to start the step-by-step section write.",
      };
    }
    if (
      record.revisionNumber !== cursor.expectedRevisionNumber ||
      !headerFieldsEqual(record.headerFields, plan.baseHeaderFields)
    ) {
      return {
        kind: "unconfirmed",
        repair: unconfirmedChangedRepair(run.commandIdentity),
      };
    }
  }

  const blockStop = await publishBlockSteps(
    record,
    plan,
    run,
    fault,
    hook,
    targetBlocks,
    cursor,
  );
  if (blockStop !== null) return blockStop;

  const headerStop = await publishHeaderStep(
    record,
    plan,
    run,
    fault,
    hook,
    cursor,
  );
  if (headerStop !== null) return headerStop;

  if (fault === memoryFaultPoints.afterWrite) {
    return {
      kind: "unconfirmed",
      repair: "Retry publish to confirm the completed section write.",
    };
  }
  return {
    kind: "written",
    after: callbacks.buildNoteRead(record, plan.section),
  };
}
