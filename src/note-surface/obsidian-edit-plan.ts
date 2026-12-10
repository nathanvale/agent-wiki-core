import { validateKeepHandle } from "../shared/note-surface.ts";
import {
  extractThirdLevelHeading,
  renderCalloutBlock,
} from "./obsidian-callout.ts";
import { isBlockMarkerKey, maxBlockKeyLength } from "../block-marker/rules.ts";
import type { BlockMarkerEdit } from "../block-marker/rules.ts";
import type {
  ObsidianHandleBinding,
  ObsidianRevisionInfo,
  ObsidianSealedBlock,
} from "./obsidian-records.ts";
import { blockKeyFromPlainBlock, normalizePlainBlock } from "./rules.ts";
import type {
  BlockKey,
  NativeBlockHandle,
  PrepareInput,
  SectionEditEntry,
  SurfaceFault,
} from "./rules.ts";

type PlannedSectionEdit = {
  readonly planned: readonly BlockMarkerEdit[];
  readonly targetSealedTexts: readonly {
    readonly key: BlockKey;
    readonly sealedText: string;
  }[];
};

type ValidatedEditEntry =
  | {
      readonly ok: true;
      readonly key: BlockKey;
      readonly planned: BlockMarkerEdit;
      readonly sealedText: string;
    }
  | { readonly ok: false; readonly fault: SurfaceFault };

function invalidEdit(repair: string): ValidatedEditEntry {
  return { ok: false, fault: { kind: "invalid-edit", repair } };
}

function validatePutEntry(
  block: Extract<SectionEditEntry, { readonly kind: "put" }>["block"],
  revision: ObsidianRevisionInfo,
  existingByKey: ReadonlyMap<BlockKey, ObsidianSealedBlock>,
  timeZone?: string,
): ValidatedEditEntry {
  if (!isBlockMarkerKey(block.key)) {
    return invalidEdit(
      `Put block key "${block.key}" must be 1 to ${String(maxBlockKeyLength)} characters with no line break, "--" or ">", and no space at either end.`,
    );
  }
  if (revision.faultedKeys.has(block.key)) {
    return invalidEdit(
      `Block "${block.key}" in "${revision.section}" has a broken block marker; put back or remove the marker named, then run the command again.`,
    );
  }
  const normalizedPlain = normalizePlainBlock(block.plain);
  if (extractThirdLevelHeading(normalizedPlain) === null) {
    return invalidEdit(
      `Put block "${block.key}" must start with a level-3 heading (### ).`,
    );
  }
  const derivedKey = blockKeyFromPlainBlock(normalizedPlain);
  if (derivedKey !== block.key) {
    return invalidEdit(
      `Put block key "${block.key}" does not match its heading key "${derivedKey}".`,
    );
  }
  const renderedLines = renderCalloutBlock(
    block.key,
    normalizedPlain,
    block.appearance,
    timeZone,
  ).split("\n");
  return {
    ok: true,
    key: block.key,
    planned: {
      kind: "put",
      key: block.key,
      interior: renderedLines,
      block: existingByKey.get(block.key) ?? null,
    },
    sealedText: renderedLines.join("\n"),
  };
}

function validateEditEntry(
  entry: SectionEditEntry,
  input: PrepareInput,
  handleMap: WeakMap<NativeBlockHandle, ObsidianHandleBinding>,
  revision: ObsidianRevisionInfo,
  existingByKey: ReadonlyMap<BlockKey, ObsidianSealedBlock>,
  timeZone?: string,
): ValidatedEditEntry {
  if (entry.kind === "put") {
    return validatePutEntry(entry.block, revision, existingByKey, timeZone);
  }
  const validated = validateKeepHandle(
    entry,
    input.base,
    handleMap,
    (binding) => binding.key,
  );
  if (!validated.ok) return validated;
  return {
    ok: true,
    key: validated.key,
    planned: { kind: "keep", block: validated.binding.block },
    sealedText: validated.binding.block.sealedText,
  };
}

export function validateAndPlanEdit(
  input: PrepareInput,
  revision: ObsidianRevisionInfo,
  handleMap: WeakMap<NativeBlockHandle, ObsidianHandleBinding>,
  timeZone?: string,
):
  | { readonly ok: true; readonly edit: PlannedSectionEdit }
  | { readonly ok: false; readonly fault: SurfaceFault } {
  if (revision.layout.matchingSections.some((section) => section.endsInFence)) {
    return {
      ok: false,
      fault: {
        kind: "invalid-edit",
        repair: `Section "${revision.section}" ends inside an open code fence; close the fence, then run the command again.`,
      },
    };
  }
  const copies = revision.layout.matchingSections;
  if (copies.slice(1).some((copy) => copy.blocks.length > 0)) {
    return {
      ok: false,
      fault: {
        kind: "invalid-edit",
        repair: `Section "${revision.section}" appears ${String(copies.length)} times in the note and a later copy holds a marked block; nothing was written. Merge the repeated "## ${revision.section}" headings into one, or rename all but one, then run the command again.`,
      },
    };
  }
  const existingByKey = new Map<BlockKey, ObsidianSealedBlock>();
  for (const block of revision.existingBlocks) {
    if (!existingByKey.has(block.key)) {
      existingByKey.set(block.key, block);
    }
  }
  const seenKeys = new Set<BlockKey>();
  const planned: BlockMarkerEdit[] = [];
  const targetSealedTexts: { key: BlockKey; sealedText: string }[] = [];

  for (const entry of input.edit) {
    const validated = validateEditEntry(
      entry,
      input,
      handleMap,
      revision,
      existingByKey,
      timeZone,
    );
    if (!validated.ok) return validated;
    if (seenKeys.has(validated.key)) {
      return {
        ok: false,
        fault: {
          kind: "invalid-edit",
          repair: `Remove duplicate block key "${validated.key}" from the edit for "${input.base.section}".`,
        },
      };
    }
    seenKeys.add(validated.key);
    planned.push(validated.planned);
    targetSealedTexts.push({
      key: validated.key,
      sealedText: validated.sealedText,
    });
  }
  return { ok: true, edit: { planned, targetSealedTexts } };
}
