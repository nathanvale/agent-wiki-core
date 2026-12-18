import {
  cloneHeaderFields,
  headerFieldsEqual,
} from "../note-contract/header-values/rules.ts";
import type {
  NoteRead,
  PublishOutcome,
  PublishRun,
  SectionEditEntry,
  SectionHeading,
} from "../note-surface/rules.ts";
import {
  cloneStoredBlock,
  getOrCreateSection,
  memoryFaultPoints,
} from "./memory-helpers.ts";
import type {
  PreparedPlan,
  StoredBlock,
  StoredRecord,
} from "./memory-helpers.ts";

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
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  return null;
}

function parseStepResume(
  resume: string | null,
  intentKey: string,
): { readonly completedBlocks: number; readonly headerWritten: boolean } {
  const parsed = parseJsonObject(resume);
  if (parsed === null || parsed["intentKey"] !== intentKey) {
    return { completedBlocks: 0, headerWritten: false };
  }
  const rawCompleted = parsed["completedBlocks"];
  const completedBlocks =
    typeof rawCompleted === "number" &&
    Number.isInteger(rawCompleted) &&
    rawCompleted >= 0
      ? rawCompleted
      : 0;
  const headerWritten = parsed["headerWritten"] === true;
  return { completedBlocks, headerWritten };
}

type PublishCallbacks = {
  readonly buildTargetBlocks: (
    record: StoredRecord,
    section: SectionHeading,
    edit: readonly SectionEditEntry[],
  ) => StoredBlock[];
  readonly buildNoteRead: (
    record: StoredRecord,
    section: SectionHeading,
  ) => NoteRead;
  readonly landedNames: Set<string>;
};

export async function publishAtomic(
  record: StoredRecord,
  plan: PreparedPlan,
  run: PublishRun,
  fault: string | null,
  callbacks: PublishCallbacks,
): Promise<PublishOutcome> {
  if (run.resume === null || !callbacks.landedNames.has(run.resume)) {
    if (fault === memoryFaultPoints.beforeWrite) {
      return {
        kind: "unconfirmed",
        repair: "Retry publish to apply the atomic section write.",
      };
    }
    const savedName = `memory:${run.operationId}`;
    await run.checkpoint(savedName);
    if (
      record.revisionNumber !== plan.baseRevisionNumber ||
      !headerFieldsEqual(record.headerFields, plan.baseHeaderFields)
    ) {
      return {
        kind: "unconfirmed",
        repair:
          "The note changed after preflight; nothing was written. Re-read the section; the next read settles this write as never started.",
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
    callbacks.landedNames.add(savedName);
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

export async function publishRecoverableSteps(
  record: StoredRecord,
  plan: PreparedPlan,
  run: PublishRun,
  fault: string | null,
  callbacks: PublishCallbacks,
): Promise<PublishOutcome> {
  const resumeState = parseStepResume(run.resume, plan.intentKey);
  let completedBlocks = resumeState.completedBlocks;
  let headerWritten = resumeState.headerWritten;
  const targetBlocks = callbacks.buildTargetBlocks(
    record,
    plan.section,
    plan.edit,
  );
  const storedSection = getOrCreateSection(record, plan.section);

  if (
    fault === memoryFaultPoints.beforeWrite &&
    completedBlocks === 0 &&
    !headerWritten
  ) {
    return {
      kind: "unconfirmed",
      repair: "Retry publish to start the step-by-step section write.",
    };
  }

  for (let index = completedBlocks; index < targetBlocks.length; index += 1) {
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
    completedBlocks = index + 1;
    await run.checkpoint(
      JSON.stringify({
        intentKey: plan.intentKey,
        completedBlocks,
        headerWritten,
      }),
    );
    if (fault === memoryFaultPoints.afterBlock(index)) {
      return {
        kind: "unconfirmed",
        repair: `Retry publish with saved step state after block ${String(index)}.`,
      };
    }
  }

  if (targetBlocks.length === 0 && completedBlocks === 0 && !headerWritten) {
    storedSection.blocks = [];
    record.revisionNumber += 1;
    await run.checkpoint(
      JSON.stringify({
        intentKey: plan.intentKey,
        completedBlocks: 0,
        headerWritten,
      }),
    );
  }

  if (plan.headerFields.length > 0 && !headerWritten) {
    record.headerFields = cloneHeaderFields(plan.targetHeaderFields);
    record.revisionNumber += 1;
    headerWritten = true;
    await run.checkpoint(
      JSON.stringify({
        intentKey: plan.intentKey,
        completedBlocks,
        headerWritten,
      }),
    );
    if (fault === memoryFaultPoints.afterHeader) {
      return {
        kind: "unconfirmed",
        repair: "Retry publish with saved step state after header write.",
      };
    }
  }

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
