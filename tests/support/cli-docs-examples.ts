import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { commonCauses, contractFor, runInProcess } from "agent-cli-kernel";
import { parseNoteEditChanges } from "agent-wiki-core/notes";
import { familyTableFrom } from "../../src/family-table/rules.ts";
import { familyCheckFor } from "../../src/family/check.ts";
import { assertIngestionDeclarations } from "../../src/ingestion/rules.ts";
import { noteEditJsonSchemaFile } from "../../src/note/edit/parse/rules.ts";
import { readRepoJson } from "./cli-docs-conformance.ts";
import { parseJsonRecord, readList, readRecord, readString } from "./json.ts";
import { readFamilyCheckFindings } from "./seal-check.ts";
import { testFolder } from "./test-folder.ts";

type FencedBlock = {
  readonly file: string;
  readonly nearestHeading: string;
  readonly language: string;
  readonly content: string;
  readonly proseBeforeBlock: string;
};

type FenceMarker = "`" | "~";

type FenceState =
  | { readonly mode: "prose"; readonly proseLines: string[] }
  | {
      readonly mode: "fence";
      readonly marker: FenceMarker;
      readonly fenceLength: number;
      readonly language: string;
      readonly buffer: string[];
      readonly proseSnapshot: string;
    };

type ParsedFencedMarkdown = {
  readonly blocks: readonly FencedBlock[];
  readonly unclosedFences: readonly string[];
};

function parseFenceOpener(line: string): {
  readonly marker: FenceMarker;
  readonly fenceLength: number;
  readonly language: string;
} | null {
  const match = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line);
  if (match === null) return null;
  const run = match[2] ?? "";
  const infoString = match[3] ?? "";
  const marker: FenceMarker = run[0] === "~" ? "~" : "`";
  if (marker === "`" && infoString.includes("`")) {
    return null;
  }
  const trimmedInfo = infoString.trim();
  const language =
    trimmedInfo.length === 0 ? "" : (trimmedInfo.split(/\s+/, 1)[0] ?? "");
  return {
    marker,
    fenceLength: run.length,
    language,
  };
}

function isFenceCloser(input: {
  readonly line: string;
  readonly marker: FenceMarker;
  readonly fenceLength: number;
}): boolean {
  const match = /^( {0,3})(`{3,}|~{3,})[ \t]*$/.exec(input.line);
  if (match === null) return false;
  const run = match[2] ?? "";
  return run[0] === input.marker && run.length >= input.fenceLength;
}

function parseFencedBlocks(input: {
  readonly file: string;
  readonly markdown: string;
}): ParsedFencedMarkdown {
  const blocks: FencedBlock[] = [];
  const unclosedFences: string[] = [];
  const lines = input.markdown.replaceAll("\r\n", "\n").split("\n");
  let nearestHeading = "";
  let state: FenceState = { mode: "prose", proseLines: [] };

  for (const line of lines) {
    switch (state.mode) {
      case "prose": {
        const opener = parseFenceOpener(line);
        if (opener !== null) {
          state = {
            mode: "fence",
            marker: opener.marker,
            fenceLength: opener.fenceLength,
            language: opener.language,
            buffer: [],
            proseSnapshot: state.proseLines.join("\n"),
          };
        } else if (/^#{1,6}\s+/.test(line)) {
          nearestHeading = line.trim();
          state = { mode: "prose", proseLines: [] };
        } else {
          state.proseLines.push(line);
        }
        break;
      }
      case "fence":
        if (
          isFenceCloser({
            line,
            marker: state.marker,
            fenceLength: state.fenceLength,
          })
        ) {
          blocks.push({
            file: input.file,
            nearestHeading,
            language: state.language,
            content: state.buffer.join("\n"),
            proseBeforeBlock: state.proseSnapshot,
          });
          state = { mode: "prose", proseLines: [] };
        } else {
          state.buffer.push(line);
        }
        break;
      default: {
        const unhandled: never = state;
        return unhandled;
      }
    }
  }

  switch (state.mode) {
    case "prose":
      break;
    case "fence": {
      const fenceRun = state.marker.repeat(state.fenceLength);
      unclosedFences.push(
        `${input.file}|${nearestHeading}: unclosed ${fenceRun}${state.language} fence at EOF. Repair: close the fenced block with ${fenceRun}.`,
      );
      break;
    }
    default: {
      const unhandled: never = state;
      return unhandled;
    }
  }

  return { blocks, unclosedFences };
}

function validatePreToolUseConfig(
  document: Record<string, unknown>,
  label: string,
): readonly string[] {
  const failures: string[] = [];
  const hooks = readRecord(document["hooks"], `${label}.hooks`);
  const preToolUse = readList(hooks["PreToolUse"], `${label}.hooks.PreToolUse`);
  if (preToolUse.length === 0) {
    failures.push(`${label}: PreToolUse hook list is empty`);
    return failures;
  }
  const firstEntry = readRecord(preToolUse[0], `${label}.PreToolUse[0]`);
  if (readString(firstEntry["matcher"], "matcher") !== "Write|Edit") {
    failures.push(`${label}: unexpected matcher`);
  }
  const nestedHooks = readList(
    firstEntry["hooks"],
    `${label}.PreToolUse[0].hooks`,
  );
  const firstCommand = readRecord(nestedHooks[0], `${label}.nested[0]`);
  if (readString(firstCommand["type"], "type") !== "command") {
    failures.push(`${label}: hook type must be command`);
  }
  if (
    !readString(firstCommand["command"], "command").includes("agent-guard.ts")
  ) {
    failures.push(`${label}: hook command must invoke agent-guard.ts`);
  }
  return failures;
}

type JsonBlockAuditContext = {
  readonly validateNoteEdit: ReturnType<Ajv2020["compile"]>;
};

type JsonBlockAuditor = (
  parsed: Record<string, unknown>,
  label: string,
  context: JsonBlockAuditContext,
) => readonly string[];

function compileNoteEditValidator(
  readJson: (relativePath: string) => Record<string, unknown>,
): ReturnType<Ajv2020["compile"]> {
  return new Ajv2020({ strict: true }).compile(
    readJson(noteEditJsonSchemaFile),
  );
}

function auditFamilyTableBlock(
  parsed: Record<string, unknown>,
  label: string,
): readonly string[] {
  const tableOutcome = familyTableFrom(parsed);
  return tableOutcome.ok
    ? []
    : [`${label}: invalid family table (${tableOutcome.detail})`];
}

function auditNoteEditBlock(
  parsed: Record<string, unknown>,
  label: string,
  context: JsonBlockAuditContext,
): readonly string[] {
  const failures: string[] = [];
  if (!context.validateNoteEdit(parsed)) {
    failures.push(`${label}: failed ${noteEditJsonSchemaFile}`);
  }
  const editOutcome = parseNoteEditChanges(parsed);
  if (!editOutcome.ok) {
    failures.push(`${label}: ${editOutcome.message}`);
  }
  return failures;
}

function auditLocatorSchemeBlock(
  parsed: Record<string, unknown>,
  label: string,
): readonly string[] {
  const unexpectedKeys = Object.keys(parsed).filter((key) => key !== "locator");
  if (unexpectedKeys.length > 0) {
    return [
      `${label}: unexpected top-level keys (${unexpectedKeys.join(", ")})`,
    ];
  }
  try {
    const locator = readRecord(parsed["locator"], `${label}.locator`);
    assertIngestionDeclarations({
      sources: { chat: { channels: ["direct"], locator } },
      kinds: { interaction: { text: false } },
      families: ["person"],
    });
    return [];
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return [`${label}: ${detail}`];
  }
}

const jsonBlockAuditors: Readonly<Record<string, JsonBlockAuditor>> = {
  "notes-and-families.md|## Editing an existing note": auditNoteEditBlock,
  "notes-and-families.md|### Variant worked example": auditFamilyTableBlock,
  "notes-and-families.md|## Worked example": auditFamilyTableBlock,
  "ingestion-and-connectors.md|## Locator scheme grammar and opaque codes":
    auditLocatorSchemeBlock,
  "privacy-and-repair.md|### Copy-and-own install": validatePreToolUseConfig,
};

function auditSingleReferenceJsonBlock(input: {
  readonly block: FencedBlock;
  readonly seenKeys: Set<string>;
  readonly context: JsonBlockAuditContext;
}): readonly string[] {
  const key = `${input.block.file}|${input.block.nearestHeading}`;
  const auditor = jsonBlockAuditors[key];
  if (auditor === undefined) {
    return [`unclassified JSON block: ${key}`];
  }
  input.seenKeys.add(key);
  try {
    return auditor(
      parseJsonRecord(input.block.content, key),
      key,
      input.context,
    );
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return [`${key}: ${detail}`];
  }
}

export function auditReferenceJsonBlocks(
  referenceFiles: Readonly<Record<string, string>>,
  options?: {
    readonly readJson?: (relativePath: string) => Record<string, unknown>;
  },
): readonly string[] {
  const failures: string[] = [];
  const seenKeys = new Set<string>();
  const context: JsonBlockAuditContext = {
    validateNoteEdit: compileNoteEditValidator(
      options?.readJson ?? readRepoJson,
    ),
  };

  for (const [file, markdown] of Object.entries(referenceFiles)) {
    const parsed = parseFencedBlocks({ file, markdown });
    failures.push(...parsed.unclosedFences);
    const jsonBlocks = parsed.blocks.filter(
      (block) => block.language === "json",
    );
    for (const block of jsonBlocks) {
      failures.push(
        ...auditSingleReferenceJsonBlock({ block, seenKeys, context }),
      );
    }
  }

  for (const key of Object.keys(jsonBlockAuditors)) {
    if (!seenKeys.has(key)) {
      failures.push(`missing expected JSON block: ${key}`);
    }
  }
  return failures;
}

function resolveWorkedExampleNotePath(input: {
  readonly wikiDir: string;
  readonly relativeNotePath: string;
  readonly label: string;
}):
  | { readonly ok: true; readonly fullNotePath: string }
  | { readonly ok: false; readonly failure: string } {
  const segments = input.relativeNotePath.split(/[\\/]/);
  if (segments.includes("..") || isAbsolute(input.relativeNotePath)) {
    return {
      ok: false,
      failure: `${input.label}: note path "${input.relativeNotePath}" escapes wiki/ subtree. Repair: use a normalized relative path inside wiki/ without ".." segments.`,
    };
  }
  const wikiSubtreeRoot = resolve(input.wikiDir, "wiki");
  const fullNotePath = resolve(input.wikiDir, input.relativeNotePath);
  const relativeToWiki = relative(wikiSubtreeRoot, fullNotePath);
  if (
    relativeToWiki.length === 0 ||
    relativeToWiki === ".." ||
    relativeToWiki.startsWith(`..${sep}`) ||
    relativeToWiki.startsWith("../") ||
    isAbsolute(relativeToWiki)
  ) {
    return {
      ok: false,
      failure: `${input.label}: note path "${input.relativeNotePath}" resolves outside wiki/ subtree. Repair: use a relative path strictly inside wiki/.`,
    };
  }
  return { ok: true, fullNotePath };
}

export async function auditWorkedExampleNotes(input: {
  readonly file: string;
  readonly markdown: string;
  readonly createWikiDir?: () => string;
}): Promise<readonly string[]> {
  const parsed = parseFencedBlocks(input);
  const failures: string[] = [...parsed.unclosedFences];
  const expectedHeadings = ["### Variant worked example", "## Worked example"];
  const createWikiDir =
    input.createWikiDir ?? (() => testFolder("docs-worked-example-"));
  const checkCli = contractFor({
    cli: "docs-check",
    commands: [familyCheckFor("docs-check")],
    causes: commonCauses,
  });

  for (const heading of expectedHeadings) {
    const label = `${input.file}|${heading}`;
    const jsonBlock = parsed.blocks.find(
      (block) => block.nearestHeading === heading && block.language === "json",
    );
    const markdownBlock = parsed.blocks.find(
      (block) =>
        block.nearestHeading === heading && block.language === "markdown",
    );
    if (jsonBlock === undefined || markdownBlock === undefined) {
      failures.push(`${label}: missing paired json and markdown blocks`);
      continue;
    }
    const pathMatch = /`(wiki\/[^`\n]+\.md)`/.exec(
      markdownBlock.proseBeforeBlock,
    );
    const relativeNotePath = pathMatch?.[1];
    if (relativeNotePath === undefined) {
      failures.push(`${label}: missing documented wiki/*.md path in prose`);
      continue;
    }

    const wikiDir = createWikiDir();
    const resolvedNote = resolveWorkedExampleNotePath({
      wikiDir,
      relativeNotePath,
      label,
    });
    if (!resolvedNote.ok) {
      failures.push(resolvedNote.failure);
      continue;
    }

    writeFileSync(
      join(wikiDir, "family-table.json"),
      jsonBlock.content,
      "utf8",
    );
    mkdirSync(dirname(resolvedNote.fullNotePath), { recursive: true });
    writeFileSync(
      resolvedNote.fullNotePath,
      `${markdownBlock.content}\n`,
      "utf8",
    );

    const run = await runInProcess(checkCli)([
      "family",
      "check",
      "--wiki",
      wikiDir,
    ]);
    if (run.kind !== "envelope" || run.exitCode !== 0) {
      failures.push(`${label}: family check failed to run cleanly`);
      continue;
    }
    const findings = readFamilyCheckFindings(run.envelope.result.data);
    if (findings.length > 0) {
      failures.push(
        `${label} (${relativeNotePath}): ${findings.map((item) => item.kind).join(", ")}`,
      );
    }
  }
  return failures;
}
