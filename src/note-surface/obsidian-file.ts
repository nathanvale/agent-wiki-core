import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { headerPattern } from "../shared/rules.ts";

export const obsidianWriteFaultPoints = [
  "before-temp-file",
  "after-temp-file",
  "after-rename",
] as const;

export type ObsidianWriteStage = (typeof obsidianWriteFaultPoints)[number];

export type ObsidianSurfaceHooks = {
  readonly shouldFailAt?: (stage: ObsidianWriteStage) => boolean;
  readonly beforeRename?: () => void | Promise<void>;
};

type SectionBounds = {
  readonly headingLineIndex: number;
  readonly bodyStartLine: number;
  readonly bodyEndLine: number;
};

const secondLevelHeadingPattern = /^## (.+?)[ \t]*$/;
const fencePattern = /^(```|~~~)/;
const tempFileSuffix = ".obsidian-surface.tmp";

function nextFence(fence: string | null, line: string): string | null {
  const match = fencePattern.exec(line);
  if (match === null) return fence;
  const marker = match[1] ?? "";
  if (fence === null) return marker;
  return fence === marker ? null : fence;
}

function bodyStartLineIndex(rawText: string): number {
  const matched = headerPattern.exec(rawText);
  if (matched === null) return 0;
  const headerLines = matched[0].split("\n");
  return matched[0].endsWith("\n")
    ? headerLines.length - 1
    : headerLines.length;
}

function findSectionBounds(
  rawText: string,
  sectionHeading: string,
): {
  readonly lines: readonly string[];
  readonly bounds: SectionBounds | null;
} {
  const normalized = rawText.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const startLine = bodyStartLineIndex(normalized);
  let fence: string | null = null;
  let headingLineIndex: number | null = null;

  for (let index = startLine; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    fence = nextFence(fence, line);
    if (fence !== null) continue;
    const headingMatch = secondLevelHeadingPattern.exec(line);
    if (headingMatch === null) continue;
    const headingName = (headingMatch[1] ?? "").trim();
    if (headingLineIndex !== null) {
      return {
        lines,
        bounds: {
          headingLineIndex,
          bodyStartLine: headingLineIndex + 1,
          bodyEndLine: index,
        },
      };
    }
    if (headingName === sectionHeading) {
      headingLineIndex = index;
    }
  }
  if (headingLineIndex !== null) {
    return {
      lines,
      bounds: {
        headingLineIndex,
        bodyStartLine: headingLineIndex + 1,
        bodyEndLine: lines.length,
      },
    };
  }
  return { lines, bounds: null };
}

export function extractSectionBodyText(
  rawText: string,
  sectionHeading: string,
): string | null {
  const { lines, bounds } = findSectionBounds(rawText, sectionHeading);
  if (bounds === null) return null;
  return lines.slice(bounds.bodyStartLine, bounds.bodyEndLine).join("\n");
}

export function replaceSectionInNote(
  rawText: string,
  sectionHeading: string,
  renderedBlocks: string,
): string {
  const { lines, bounds } = findSectionBounds(rawText, sectionHeading);
  if (bounds === null) {
    const trimmed = rawText.replace(/\r\n?/g, "\n").trimEnd();
    if (renderedBlocks === "") {
      return `${trimmed}\n\n## ${sectionHeading}\n`;
    }
    return `${trimmed}\n\n## ${sectionHeading}\n\n${renderedBlocks}\n`;
  }
  const before = lines.slice(0, bounds.bodyStartLine).join("\n");
  const afterLines = lines.slice(bounds.bodyEndLine);
  const hasFollowingSection = bounds.bodyEndLine < lines.length;
  if (hasFollowingSection) {
    const after = afterLines.join("\n");
    if (renderedBlocks === "") {
      return `${before}\n\n${after}`;
    }
    return `${before}\n\n${renderedBlocks}\n\n${after}`;
  }
  if (renderedBlocks === "") {
    return `${before}\n`;
  }
  return `${before}\n\n${renderedBlocks}\n`;
}

export function obsidianTempPathFor(filePath: string): string {
  return join(dirname(filePath), `.${basename(filePath)}${tempFileSuffix}`);
}

export function removeLeftoverTempFile(filePath: string): void {
  rmSync(obsidianTempPathFor(filePath), { force: true });
}

export function readFileBytesOptional(filePath: string): Buffer | null {
  try {
    return readFileSync(filePath);
  } catch {
    return null;
  }
}

export type AtomicWriteResult =
  | { readonly kind: "written" }
  | { readonly kind: "unconfirmed"; readonly repair: string };

export async function writeNoteFileAtomic(
  filePath: string,
  baseBytes: Buffer,
  nextBytes: Buffer,
  hooks?: ObsidianSurfaceHooks,
): Promise<AtomicWriteResult> {
  removeLeftoverTempFile(filePath);

  if (hooks?.shouldFailAt?.("before-temp-file") === true) {
    return {
      kind: "unconfirmed",
      repair: "Retry publish to write the note.",
    };
  }

  const currentBeforeTemp = readFileBytesOptional(filePath);
  if (currentBeforeTemp !== null && currentBeforeTemp.equals(nextBytes)) {
    return { kind: "written" };
  }

  const tempPath = obsidianTempPathFor(filePath);
  writeFileSync(tempPath, nextBytes);

  if (hooks?.shouldFailAt?.("after-temp-file") === true) {
    return {
      kind: "unconfirmed",
      repair: "Retry publish to complete the note write.",
    };
  }

  if (hooks?.beforeRename !== undefined) {
    await hooks.beforeRename();
  }

  const currentBeforeRename = readFileBytesOptional(filePath);
  if (currentBeforeRename === null || !currentBeforeRename.equals(baseBytes)) {
    rmSync(tempPath, { force: true });
    return {
      kind: "unconfirmed",
      repair:
        "The note changed on disk before rename; re-read the section and retry without overwriting external edits.",
    };
  }

  renameSync(tempPath, filePath);

  if (hooks?.shouldFailAt?.("after-rename") === true) {
    return {
      kind: "unconfirmed",
      repair: "Retry publish to confirm the note write.",
    };
  }

  return { kind: "written" };
}
