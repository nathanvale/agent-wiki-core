import {
  cloneHeaderFields,
  headerFieldsEqual,
} from "../note-contract/header-values/rules.ts";
import {
  blockKeyFromPlainBlock,
  normalizePlainBlock,
  preparedPublication,
  privacyLevelExceeds,
} from "../note-surface/rules.ts";
import type {
  BlockKey,
  HeaderValue,
  NativeBlockHandle,
  PreflightOutcome,
  PrepareInput,
  PrepareOutcome,
  PreparedPublication,
  PublishOutcome,
  PublishRun,
  ReadOptions,
  ReadOutcome,
  RecordId,
  RecordListEntry,
  SectionHeading,
  SurfaceProfile,
  SurfaceRevision,
} from "../note-surface/rules.ts";
import {
  applyHeaderValue,
  asyncIterableFrom,
  cloneStoredBlock,
  computeEditChanged,
  defaultMemorySurfaceProfile,
  faultPointsFor,
  getOrCreateSection,
  memoryFaultPoints,
} from "./memory-helpers.ts";
import type {
  HandleBinding,
  MemoryBlockEdit,
  MemoryBlockSeed,
  MemoryNoteSurface,
  MemoryNoteSurfaceSeed,
  MemoryRefusedRecordSeed,
  PreparedPlan,
  StoredRecord,
} from "./memory-helpers.ts";
import { publishAtomic, publishRecoverableSteps } from "./memory-publish.ts";
import type { PublishPointHook } from "./memory-publish.ts";
import {
  buildNoteRead,
  buildTargetBlocks,
  createInitialRecords,
  createStoredBlock,
  createStoredSection,
  planMemoryHeaderWrites,
  validatePrepareInput,
} from "./memory-read.ts";
import type { MemoryStoreContext, RevisionInfo } from "./memory-read.ts";

export function memoryNoteSurface(
  seed: MemoryNoteSurfaceSeed = {},
): MemoryNoteSurface {
  let currentProfile: SurfaceProfile = Object.freeze({
    ...defaultMemorySurfaceProfile,
    ...seed.profile,
  });
  let nextAdapterKeyNumber = 1;
  let armedFault: string | null = null;
  let armedHook: PublishPointHook | null = null;
  const refusedRecords: readonly MemoryRefusedRecordSeed[] = [
    ...(seed.refusedRecords ?? []),
  ];
  const readCounts = new Map<string, number>();
  const preparedMap = new WeakMap<PreparedPublication, PreparedPlan>();
  const unsupportedHeaderKeys =
    seed.unsupportedHeaderFields === undefined
      ? undefined
      : new Set(seed.unsupportedHeaderFields);

  const storeContext: MemoryStoreContext = {
    assignAdapterKeys: seed.adapterKeys === true,
    allocateAdapterKey(): string {
      const id = `mem-block-${String(nextAdapterKeyNumber)}`;
      nextAdapterKeyNumber += 1;
      return id;
    },
    revisionMap: new WeakMap<SurfaceRevision, RevisionInfo>(),
    handleMap: new WeakMap<NativeBlockHandle, HandleBinding>(),
  };

  const records = createInitialRecords(storeContext, seed.records);

  function requireRecord(recordId: RecordId): StoredRecord {
    const record = records.get(recordId);
    if (record === undefined) {
      throw new Error(`Unknown record "${recordId}" on memory note surface.`);
    }
    return record;
  }

  const publishCallbacks = {
    buildTargetBlocks: (
      record: StoredRecord,
      section: SectionHeading,
      edit: PreparedPlan["edit"],
    ) => buildTargetBlocks(storeContext, record, section, edit),
    buildNoteRead: (record: StoredRecord, section: SectionHeading) =>
      buildNoteRead(storeContext, record, section),
  };

  return {
    get profile(): SurfaceProfile {
      return currentProfile;
    },

    setProfile(patch: Partial<SurfaceProfile>): void {
      currentProfile = Object.freeze({ ...currentProfile, ...patch });
    },

    list(options?: ReadOptions): AsyncIterable<RecordListEntry> {
      if (options?.signal?.aborted === true) {
        return asyncIterableFrom([
          {
            kind: "refused",
            recordId: null,
            fault: {
              kind: "unavailable",
              repair: "Retry listing without an aborted signal.",
            },
          },
        ]);
      }
      const entries: RecordListEntry[] = [];
      for (const record of records.values()) {
        entries.push({
          kind: "record",
          recordId: record.recordId,
          family: record.family,
          location: record.location,
        });
      }
      for (const refused of refusedRecords) {
        entries.push({
          kind: "refused",
          recordId: refused.recordId,
          fault: refused.fault,
        });
      }
      return asyncIterableFrom(entries);
    },

    read(
      recordId: RecordId,
      section: SectionHeading,
      options?: ReadOptions,
    ): Promise<ReadOutcome> {
      const countKey = `${recordId}\0${section}`;
      readCounts.set(countKey, (readCounts.get(countKey) ?? 0) + 1);
      if (options?.signal?.aborted === true) {
        return Promise.resolve({
          kind: "refused",
          fault: {
            kind: "unavailable",
            repair: "Retry the read without an aborted signal.",
          },
        });
      }
      const record = records.get(recordId);
      if (record === undefined) {
        return Promise.resolve({
          kind: "refused",
          fault: {
            kind: "missing-record",
            repair: `Check record "${recordId}" before reading "${section}".`,
          },
        });
      }
      return Promise.resolve({
        kind: "read",
        note: buildNoteRead(storeContext, record, section),
      });
    },

    prepare(input: PrepareInput): PrepareOutcome {
      const validated = validatePrepareInput(
        storeContext,
        currentProfile,
        input,
      );
      if (!validated.ok) {
        return { kind: "refused", fault: validated.fault };
      }
      const record = records.get(input.base.recordId);
      if (record === undefined) {
        return {
          kind: "refused",
          fault: {
            kind: "missing-record",
            repair: `Record "${input.base.recordId}" is no longer present.`,
          },
        };
      }
      const headerPlan = planMemoryHeaderWrites(
        seed.wikiRoot,
        unsupportedHeaderKeys,
        record,
        input,
      );
      if (!headerPlan.ok) {
        return { kind: "refused", fault: headerPlan.fault };
      }
      const changed = computeEditChanged(input, headerPlan.headerFields);
      const prepared = preparedPublication({
        recordId: input.base.recordId,
        section: input.base.section,
        intentKey: input.intentKey,
        changed,
      });
      const currentBlocks =
        record.sections
          .get(input.base.section)
          ?.blocks.map((block) => cloneStoredBlock(block)) ?? [];
      preparedMap.set(prepared, {
        recordId: input.base.recordId,
        section: input.base.section,
        intentKey: input.intentKey,
        privacy: input.privacy,
        baseRevisionNumber: validated.revisionInfo.revisionNumber,
        edit: [...input.edit],
        headerFields: [...input.headerFields],
        baseHeaderFields: cloneHeaderFields(input.base.context.headerFields),
        targetHeaderFields: headerPlan.headerFields,
        changed,
        baseBlocks: currentBlocks,
      });
      return { kind: "ok", prepared };
    },

    preflight(
      prepared: PreparedPublication,
      signal?: AbortSignal,
    ): Promise<PreflightOutcome> {
      if (signal?.aborted === true) {
        return Promise.resolve({
          kind: "refused",
          fault: {
            kind: "unavailable",
            repair: "Retry preflight without an aborted signal.",
          },
        });
      }
      const plan = preparedMap.get(prepared);
      if (plan === undefined) {
        return Promise.resolve({
          kind: "refused",
          fault: {
            kind: "invalid-edit",
            repair: "Prepare the publication on this surface before preflight.",
          },
        });
      }
      const record = records.get(plan.recordId);
      if (record === undefined) {
        return Promise.resolve({
          kind: "refused",
          fault: {
            kind: "missing-record",
            repair: `Record "${plan.recordId}" is no longer present.`,
          },
        });
      }
      if (
        record.revisionNumber !== plan.baseRevisionNumber ||
        !headerFieldsEqual(record.headerFields, plan.baseHeaderFields)
      ) {
        return Promise.resolve({
          kind: "refused",
          fault: {
            kind: "conflict",
            repair: `Re-read "${plan.section}" on "${plan.recordId}" and prepare the edit again.`,
          },
        });
      }
      return Promise.resolve({ kind: "ok" });
    },

    async publish(
      prepared: PreparedPublication,
      run: PublishRun,
    ): Promise<PublishOutcome> {
      const fault = armedFault;
      armedFault = null;
      const hook = armedHook;
      armedHook = null;
      if (run.signal.aborted) {
        return {
          kind: "unconfirmed",
          repair: "Retry publish without an aborted signal.",
        };
      }
      const plan = preparedMap.get(prepared);
      if (plan === undefined) {
        return {
          kind: "unconfirmed",
          repair: "Prepare the publication on this surface before publish.",
        };
      }
      if (privacyLevelExceeds(plan.privacy, currentProfile.highestLevel)) {
        return {
          kind: "unconfirmed",
          repair: `Keep ${plan.privacy} notes in locked storage; surface "${currentProfile.surface}" holds at most "${currentProfile.highestLevel}".`,
        };
      }
      const record = records.get(plan.recordId);
      if (record === undefined) {
        return {
          kind: "unconfirmed",
          repair: `Record "${plan.recordId}" is no longer present.`,
        };
      }
      if (!plan.changed) {
        if (fault === memoryFaultPoints.beforeWrite) {
          return {
            kind: "unconfirmed",
            repair: "Retry publish to apply the section write.",
          };
        }
        return {
          kind: "unchanged",
          after: buildNoteRead(storeContext, record, plan.section),
        };
      }
      if (currentProfile.publication === "atomic-file") {
        return publishAtomic(record, plan, run, fault, hook, publishCallbacks);
      }
      return publishRecoverableSteps(
        record,
        plan,
        run,
        fault,
        hook,
        publishCallbacks,
      );
    },

    editBlock(
      recordId: RecordId,
      section: SectionHeading,
      key: BlockKey,
      edit: MemoryBlockEdit,
    ): void {
      const record = requireRecord(recordId);
      const storedSection = getOrCreateSection(record, section);
      const target = storedSection.blocks.find((block) => block.key === key);
      if (target === undefined) {
        throw new Error(
          `Unknown block "${key}" in section "${section}" of "${recordId}".`,
        );
      }
      if (edit.plain !== undefined) {
        target.plain =
          edit.plain === null ? null : normalizePlainBlock(edit.plain);
        if (edit.key === undefined && target.plain !== null) {
          target.key = blockKeyFromPlainBlock(target.plain);
        }
      }
      if (edit.key !== undefined) target.key = edit.key;
      if (edit.appearance !== undefined) target.appearance = edit.appearance;
      if (edit.finding !== undefined) target.finding = edit.finding;
      if (edit.nativeBytes !== undefined) target.nativeBytes = edit.nativeBytes;
      record.revisionNumber += 1;
    },

    deleteBlock(
      recordId: RecordId,
      section: SectionHeading,
      key: BlockKey,
    ): void {
      const record = requireRecord(recordId);
      const storedSection = getOrCreateSection(record, section);
      const index = storedSection.blocks.findIndex(
        (block) => block.key === key,
      );
      if (index === -1) {
        throw new Error(
          `Unknown block "${key}" in section "${section}" of "${recordId}".`,
        );
      }
      storedSection.blocks.splice(index, 1);
      record.revisionNumber += 1;
    },

    addBlock(
      recordId: RecordId,
      section: SectionHeading,
      block: MemoryBlockSeed,
    ): void {
      const record = requireRecord(recordId);
      const storedSection = getOrCreateSection(record, section);
      storedSection.blocks.push(createStoredBlock(storeContext, block));
      record.revisionNumber += 1;
    },

    setSectionMarkdown(
      recordId: RecordId,
      section: SectionHeading,
      markdown: string,
    ): void {
      const record = requireRecord(recordId);
      record.sections.set(section, createStoredSection(storeContext, markdown));
      record.revisionNumber += 1;
    },

    editHeaderField(
      recordId: RecordId,
      name: string,
      value: HeaderValue | undefined,
    ): void {
      const record = requireRecord(recordId);
      applyHeaderValue(record.headerFields, name, value);
      record.revisionNumber += 1;
    },

    nativeBytesOf(
      recordId: RecordId,
      section: SectionHeading,
      key: BlockKey,
    ): string | null {
      const block = records
        .get(recordId)
        ?.sections.get(section)
        ?.blocks.find((candidate) => candidate.key === key);
      return block?.nativeBytes ?? null;
    },

    readCount(recordId?: RecordId, section?: SectionHeading): number {
      if (recordId !== undefined && section !== undefined) {
        return readCounts.get(`${recordId}\0${section}`) ?? 0;
      }
      let total = 0;
      for (const [key, count] of readCounts.entries()) {
        if (recordId !== undefined && !key.startsWith(`${recordId}\0`)) {
          continue;
        }
        total += count;
      }
      return total;
    },

    faultPoints(blockCount = 2): readonly string[] {
      return faultPointsFor(currentProfile.publication, blockCount);
    },

    failNextPublishAt(faultPoint: string | null): void {
      armedFault = faultPoint;
    },

    onNextPublishPoint(point: string | null, action?: () => void): void {
      armedHook =
        point === null || action === undefined ? null : { point, action };
    },
  };
}
