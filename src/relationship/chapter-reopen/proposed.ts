import {
  type ObservedBlock,
  type PreparedSectionPublication,
  type PrivacyLevel,
  type RecordId,
  type SectionAccess,
  type SectionRead,
  normalizePlainBlock,
} from "../../note-surface/rules.ts";
import type { ItemStoreSelection } from "../../shared/item-store/identity.ts";
import {
  readReopenRequest,
  recordProposedReopenLines,
} from "../../shared/item-store/reopen-requests.ts";
import {
  type ProposedReopenLine,
  type ReopenRequest,
  mergeProposedReopenLines,
  parseProposedReopenLine,
  reopenProposedLinesLimit,
} from "../../shared/item-store/reopen-requests/rules.ts";
import type { ChapterKey } from "../../shared/item-store/rules.ts";
import { sealOfBlock } from "../../shared/section-seals.ts";
import {
  archetypeFieldMapOf,
  sectionHeaderContractFindings,
} from "../chapter-apply/read-back.ts";
import {
  noteOnlyLinesBetween,
  planChapterRepairSection,
} from "../chapter-apply/repair/rules.ts";
import { preparePendingSectionSettle } from "../chapter-apply/settle.ts";
import { notePrivacyLevelForWiki } from "../privacy/check.ts";
import {
  type ApprovedBlockEntry,
  resolveApprovedChapterForRevision,
} from "../revisions/rules.ts";
import {
  type ChapterReopenCommandOptions,
  type ParsedReopenInput,
  type PrepareReopenOutcome,
  type ReopenActionPlan,
  type StoreReadRefusal,
  captureStoreRefusal,
  mapSurfaceFault,
  readExistingReopenRequest,
  readSectionAndChapter,
} from "./prepare.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

async function verifyChapterSealedReadBack(params: {
  readonly access: SectionAccess;
  readonly recordId: RecordId;
  readonly chapterKey: ChapterKey;
  readonly expectedSeal: string;
  readonly options: ChapterReopenCommandOptions;
}): Promise<boolean> {
  const readBack = await params.options.readSection(
    params.access,
    params.recordId,
    params.options.relationship.sectionHeading,
  );
  if (readBack.kind !== "read" || readBack.section.pending !== null) {
    return false;
  }
  const resolved = resolveApprovedChapterForRevision({
    section: readBack.section,
    matched: params.options.matchedEntriesOf(readBack.section),
    chapterKey: params.chapterKey,
    sealOf: sealOfBlock,
  });
  return (
    resolved.ok &&
    resolved.noteState.kind === "sealed" &&
    resolved.entry.seal === params.expectedSeal
  );
}

async function prepareSealedFromEdit(params: {
  readonly identity: string;
  readonly access: SectionAccess;
  readonly section: SectionRead;
  readonly entry: ApprovedBlockEntry;
  readonly privacy: PrivacyLevel;
  readonly input: ParsedReopenInput;
  readonly existingRequest: ReopenRequest | null;
  readonly options: ChapterReopenCommandOptions;
}): Promise<PrepareReopenOutcome> {
  const {
    identity,
    access,
    section,
    entry,
    privacy,
    input,
    existingRequest,
    options,
  } = params;
  let settlePublication: PreparedSectionPublication | null = null;
  if (section.pending !== null) {
    const settled = preparePendingSectionSettle({
      access,
      section,
      privacy,
      commandIdentity: identity,
      publishSection: options.publishSection,
    });
    if (settled !== null) {
      if (settled.kind === "refused") {
        return { ok: false, failure: mapSurfaceFault(settled.fault) };
      }
      const preflight = await settled.publication.preflight();
      if (preflight.kind === "refused") {
        return { ok: false, failure: mapSurfaceFault(preflight.fault) };
      }
      settlePublication = settled.publication;
    }
  }
  let commitFailed = false;
  return {
    ok: true,
    plan: {
      execute: async (operationId, nowIso) => {
        if (settlePublication === null) return;
        const committed = await settlePublication.commit({
          operationId,
          writtenAt: nowIso,
        });
        if (committed.kind !== "written" && committed.kind !== "unchanged") {
          commitFailed = true;
        }
      },
      readBack: async () => {
        if (commitFailed) return false;
        return verifyChapterSealedReadBack({
          access,
          recordId: input.recordId,
          chapterKey: input.chapterKey,
          expectedSeal: entry.seal,
          options,
        });
      },
      reply: () => ({
        message: `Chapter reopen for ${input.recordId} (${input.chapterKey}): unchanged (${section.note.location.label}).`,
        data: {
          status: "unchanged",
          record: input.recordId,
          chapterKey: input.chapterKey,
          requestState: existingRequest?.state ?? null,
          ...(existingRequest === null
            ? {}
            : { proposedLines: existingRequest.proposedLines }),
          location: section.note.location.label,
        },
      }),
      failedAfterStart: () => commitFailed,
      storeRefusal: () => null,
    },
  };
}

function extractAddedProposedLines(
  block: ObservedBlock,
  entry: ApprovedBlockEntry,
): readonly [ProposedReopenLine, ...ProposedReopenLine[]] | null {
  const rawAdded = noteOnlyLinesBetween(
    block,
    normalizePlainBlock(entry.plainText),
  );
  const parsedAdded: ProposedReopenLine[] = [];
  for (const line of rawAdded) {
    const parsedLine = parseProposedReopenLine(line.trim());
    if (parsedLine !== null) parsedAdded.push(parsedLine);
  }
  const [firstAdded, ...restAdded] = parsedAdded;
  return firstAdded === undefined ? null : [firstAdded, ...restAdded];
}

function buildProposedReopenPlan(params: {
  readonly access: SectionAccess;
  readonly section: SectionRead;
  readonly entry: ApprovedBlockEntry;
  readonly input: ParsedReopenInput;
  readonly selection: ItemStoreSelection;
  readonly existingRequest: ReopenRequest | null;
  readonly nonEmptyAdded:
    | readonly [ProposedReopenLine, ...ProposedReopenLine[]]
    | null;
  readonly publication: PreparedSectionPublication;
  readonly options: ChapterReopenCommandOptions;
}): ReopenActionPlan {
  const {
    access,
    section,
    entry,
    input,
    selection,
    existingRequest,
    nonEmptyAdded,
    publication,
    options,
  } = params;
  let writeFailed = false;
  let storeRefusal: StoreReadRefusal | null = null;
  let storedState: "proposed" | "open" =
    existingRequest?.state === "open" ? "open" : "proposed";
  let storedLines: readonly string[] = nonEmptyAdded ?? [];

  return {
    execute: async (operationId, nowIso) => {
      if (nonEmptyAdded !== null) {
        const recorded = recordProposedReopenLines({
          selection,
          recordId: input.recordId,
          chapterKey: input.chapterKey,
          lines: nonEmptyAdded,
          targetSeal: entry.seal,
          nowIso,
          operationId,
        });
        if (recorded.kind === "refused") {
          storeRefusal = captureStoreRefusal(recorded);
          writeFailed = true;
          return;
        }
        if (recorded.value.kind !== "recorded") {
          writeFailed = true;
          return;
        }
        storedState = recorded.value.request.state;
        storedLines = recorded.value.request.proposedLines;
      }
      const committed = await publication.commit({
        operationId,
        writtenAt: nowIso,
      });
      if (committed.kind !== "written" && committed.kind !== "unchanged") {
        writeFailed = true;
      }
    },
    readBack: async () => {
      if (writeFailed) return false;
      if (nonEmptyAdded !== null) {
        const check = readReopenRequest({
          selection,
          recordId: input.recordId,
          chapterKey: input.chapterKey,
        });
        if (
          check.kind !== "ok" ||
          check.value === null ||
          (check.value.state !== "proposed" && check.value.state !== "open")
        ) {
          return false;
        }
        const held = new Set<string>(check.value.proposedLines);
        if (nonEmptyAdded.some((line) => !held.has(line))) return false;
      }
      return verifyChapterSealedReadBack({
        access,
        recordId: input.recordId,
        chapterKey: input.chapterKey,
        expectedSeal: entry.seal,
        options,
      });
    },
    reply: () =>
      nonEmptyAdded === null
        ? {
            message: `Chapter reopen for ${input.recordId} (${input.chapterKey}): restored sealed chapter in ${section.note.location.label}.`,
            data: {
              status: "restored",
              record: input.recordId,
              chapterKey: input.chapterKey,
              proposedLines: [],
              location: section.note.location.label,
            },
          }
        : {
            message: `Chapter reopen for ${input.recordId} (${input.chapterKey}): recorded ${String(storedLines.length)} proposed line${storedLines.length === 1 ? "" : "s"} and restored sealed chapter in ${section.note.location.label}.`,
            data: {
              status: "proposed",
              record: input.recordId,
              chapterKey: input.chapterKey,
              requestState: storedState,
              proposedLines: storedLines,
              location: section.note.location.label,
            },
          },
    failedAfterStart: () => writeFailed,
    storeRefusal: () => storeRefusal,
  };
}

async function prepareBrokenSealFromEdit(params: {
  readonly identity: string;
  readonly access: SectionAccess;
  readonly section: SectionRead;
  readonly block: ObservedBlock;
  readonly entry: ApprovedBlockEntry;
  readonly privacy: Extract<
    ReturnType<typeof notePrivacyLevelForWiki>,
    { readonly ok: true }
  >;
  readonly input: ParsedReopenInput;
  readonly selection: ItemStoreSelection;
  readonly existingRequest: ReopenRequest | null;
  readonly options: ChapterReopenCommandOptions;
}): Promise<PrepareReopenOutcome> {
  const {
    identity,
    access,
    section,
    block,
    entry,
    privacy,
    input,
    selection,
    existingRequest,
    options,
  } = params;
  const headerFindings = sectionHeaderContractFindings(access, section, {
    family: privacy.effectiveFamily,
    archetypeFields: archetypeFieldMapOf(privacy.composedArchetype),
  });
  if (headerFindings.length > 0) {
    const details = headerFindings.map((finding) => finding.detail).join(" ");
    return {
      ok: false,
      failure: mapSurfaceFault({
        kind: "invalid-edit",
        repair: refusalLine({
          problem: `${details}`,
          repair: `fix the note header fields in ${section.note.location.label} and run chapter reopen --wiki <root> --record ${input.recordId} --reference ${input.chapterKey} --from-edit again.`,
        }),
      }),
    };
  }

  const nonEmptyAdded = extractAddedProposedLines(block, entry);
  if (nonEmptyAdded !== null) {
    const existingLines =
      existingRequest !== null &&
      (existingRequest.state === "proposed" || existingRequest.state === "open")
        ? existingRequest.proposedLines
        : [];
    const merged = mergeProposedReopenLines({
      existing: existingLines,
      incoming: nonEmptyAdded,
    });
    if (!merged.ok) {
      return {
        ok: false,
        failure: {
          kind: "precondition",
          message: refusalLine({
            problem: `Proposed reopen lines exceed ${String(reopenProposedLinesLimit)} characters.`,
            repair:
              "shorten the hand edit or dismiss the existing proposal before running chapter reopen --from-edit again.",
          }),
        },
      };
    }
  }

  const repairPlan = planChapterRepairSection({
    section,
    approvedMatched: [
      {
        block,
        entry: {
          blockKey: entry.blockKey,
          seal: entry.seal,
          fields: entry.fields,
          plainText: entry.plainText,
        },
      },
    ],
    approvedMissing: [],
    sealOf: sealOfBlock,
  });
  if (repairPlan === null) {
    return {
      ok: false,
      failure: {
        kind: "precondition",
        message: refusalLine({
          problem: `Chapter ${input.chapterKey} did not need restoration.`,
          repair: "run family check --wiki <root> and retry.",
        }),
      },
    };
  }

  const published = options.publishSection(access, {
    base: section,
    edit: repairPlan.edit,
    headerFields: [],
    fields: repairPlan.fields,
    privacy: privacy.noteLevel,
    commandIdentity: identity,
    repairApprovedKeys: repairPlan.repairApprovedKeys,
  });
  if (published.kind === "refused") {
    return { ok: false, failure: mapSurfaceFault(published.fault) };
  }
  const preflight = await published.publication.preflight();
  if (preflight.kind === "refused") {
    return { ok: false, failure: mapSurfaceFault(preflight.fault) };
  }

  return {
    ok: true,
    plan: buildProposedReopenPlan({
      access,
      section,
      entry,
      input,
      selection,
      existingRequest,
      nonEmptyAdded,
      publication: published.publication,
      options,
    }),
  };
}

export async function prepareProposedReopen(params: {
  readonly identity: string;
  readonly wikiRoot: string;
  readonly input: ParsedReopenInput;
  readonly selection: ItemStoreSelection;
  readonly options: ChapterReopenCommandOptions;
}): Promise<PrepareReopenOutcome> {
  const { identity, wikiRoot, input, selection, options } = params;
  const loaded = await readSectionAndChapter({
    wikiRoot,
    recordId: input.recordId,
    chapterKey: input.chapterKey,
    options,
  });
  if (!loaded.ok) return loaded;
  if (loaded.noteState.kind === "missing") {
    return {
      ok: false,
      failure: {
        kind: "precondition",
        message: refusalLine({
          problem: `Chapter ${input.chapterKey} is missing from the note.`,
          repair: `run chapter apply --wiki <root> --record ${input.recordId} --repair to restore it.`,
        }),
      },
    };
  }
  const privacy = notePrivacyLevelForWiki({
    wikiRoot,
    recordId: input.recordId,
    note: loaded.section.note,
    relationship: options.relationship,
    listedFamily: loaded.listedFamily,
  });
  if (!privacy.ok) {
    return {
      ok: false,
      failure: { kind: "precondition", message: privacy.message },
    };
  }
  const existing = readExistingReopenRequest({
    selection,
    recordId: input.recordId,
    chapterKey: input.chapterKey,
  });
  if (!existing.ok) return existing;
  const existingRequest = existing.request;
  if (loaded.noteState.kind === "sealed") {
    return prepareSealedFromEdit({
      identity,
      access: loaded.access,
      section: loaded.section,
      entry: loaded.entry,
      privacy: privacy.noteLevel,
      input,
      existingRequest,
      options,
    });
  }
  return prepareBrokenSealFromEdit({
    identity,
    access: loaded.access,
    section: loaded.section,
    block: loaded.noteState.block,
    entry: loaded.entry,
    privacy,
    input,
    selection,
    existingRequest,
    options,
  });
}
