import type {
  NoteRead,
  PublishOutcome,
  PublishRun,
  SectionEditEntry,
  SectionHeading,
} from "../note-surface/rules.ts";
import {
  applyHeaderFields,
  cloneStoredBlock,
  getOrCreateSection,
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

function parseStepResume(
  resume: string | null,
  intentKey: string,
): { readonly completedBlocks: number; readonly headerDone: boolean } {
  const parsed = parseJsonObject(resume);
  if (parsed === null || parsed["intentKey"] !== intentKey) {
    return { completedBlocks: 0, headerDone: false };
  }
  const rawCompleted = parsed["completedBlocks"];
  const completedBlocks =
    typeof rawCompleted === "number" &&
    Number.isInteger(rawCompleted) &&
    rawCompleted >= 0
      ? rawCompleted
      : 0;
  const headerDone = parsed["headerDone"] === true;
  return { completedBlocks, headerDone };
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
  callbacks: PublishCallbacks,
): Promise<PublishOutcome> {
  if (!isAtomicAlreadyWritten(run.resume, plan.intentKey)) {
    if (fault === "before-write") {
      return {
        kind: "unconfirmed",
        repair: "Retry publish to apply the atomic section write.",
      };
    }
    const targetBlocks = callbacks.buildTargetBlocks(
      record,
      plan.section,
      plan.edit,
    );
    const storedSection = getOrCreateSection(record, plan.section);
    storedSection.blocks = targetBlocks;
    applyHeaderFields(record.headerFields, plan.headerFields);
    record.revisionNumber += 1;
    await run.checkpoint(
      JSON.stringify({ intentKey: plan.intentKey, stage: "written" }),
    );
    if (fault === "after-write") {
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
  const headerDone = resumeState.headerDone;
  const targetBlocks = callbacks.buildTargetBlocks(
    record,
    plan.section,
    plan.edit,
  );
  const storedSection = getOrCreateSection(record, plan.section);

  if (fault === "before-write" && completedBlocks === 0 && !headerDone) {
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
        headerDone,
      }),
    );
    if (fault === `after-block-${String(index)}`) {
      return {
        kind: "unconfirmed",
        repair: `Retry publish with saved step state after block ${String(index)}.`,
      };
    }
  }

  if (targetBlocks.length === 0 && completedBlocks === 0) {
    storedSection.blocks = [];
    record.revisionNumber += 1;
    await run.checkpoint(
      JSON.stringify({
        intentKey: plan.intentKey,
        completedBlocks: 0,
        headerDone,
      }),
    );
  }

  if (plan.headerFields.length > 0 && !headerDone) {
    applyHeaderFields(record.headerFields, plan.headerFields);
    record.revisionNumber += 1;
    await run.checkpoint(
      JSON.stringify({
        intentKey: plan.intentKey,
        completedBlocks: targetBlocks.length,
        headerDone: true,
      }),
    );
    if (fault === "after-header") {
      return {
        kind: "unconfirmed",
        repair: "Retry publish with saved step state after header fields.",
      };
    }
  }

  if (fault === "after-write") {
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
