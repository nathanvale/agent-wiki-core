import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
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

function parseFencedBlocks(input: {
  readonly file: string;
  readonly markdown: string;
}): readonly FencedBlock[] {
  const blocks: FencedBlock[] = [];
  const lines = input.markdown.split("\n");
  let nearestHeading = "";
  let inFence = false;
  let language = "";
  let buffer: string[] = [];
  let proseLines: string[] = [];
  let proseSnapshot = "";

  for (const line of lines) {
    if (!inFence && line.startsWith("```")) {
      inFence = true;
      language = line.slice(3).trim();
      buffer = [];
      proseSnapshot = proseLines.join("\n");
      continue;
    }
    if (inFence && line.startsWith("```")) {
      blocks.push({
        file: input.file,
        nearestHeading,
        language,
        content: buffer.join("\n"),
        proseBeforeBlock: proseSnapshot,
      });
      inFence = false;
      language = "";
      buffer = [];
      proseLines = [];
      continue;
    }
    if (inFence) {
      buffer.push(line);
      continue;
    }
    if (/^#{1,6}\s+/.test(line)) {
      nearestHeading = line.trim();
      proseLines = [];
    } else {
      proseLines.push(line);
    }
  }
  return blocks;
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

const noteEditValidator = new Ajv2020({ strict: true }).compile(
  readRepoJson(noteEditJsonSchemaFile),
);

type JsonBlockAuditor = (
  parsed: Record<string, unknown>,
  label: string,
) => readonly string[];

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
): readonly string[] {
  const failures: string[] = [];
  if (!noteEditValidator(parsed)) {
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
}): readonly string[] {
  const key = `${input.block.file}|${input.block.nearestHeading}`;
  const auditor = jsonBlockAuditors[key];
  if (auditor === undefined) {
    return [`unclassified JSON block: ${key}`];
  }
  input.seenKeys.add(key);
  try {
    return auditor(parseJsonRecord(input.block.content, key), key);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return [`${key}: ${detail}`];
  }
}

export function auditReferenceJsonBlocks(
  referenceFiles: Readonly<Record<string, string>>,
): readonly string[] {
  const failures: string[] = [];
  const seenKeys = new Set<string>();

  for (const [file, markdown] of Object.entries(referenceFiles)) {
    const jsonBlocks = parseFencedBlocks({ file, markdown }).filter(
      (block) => block.language === "json",
    );
    for (const block of jsonBlocks) {
      failures.push(...auditSingleReferenceJsonBlock({ block, seenKeys }));
    }
  }

  for (const key of Object.keys(jsonBlockAuditors)) {
    if (!seenKeys.has(key)) {
      failures.push(`missing expected JSON block: ${key}`);
    }
  }
  return failures;
}

export async function auditWorkedExampleNotes(input: {
  readonly file: string;
  readonly markdown: string;
}): Promise<readonly string[]> {
  const failures: string[] = [];
  const blocks = parseFencedBlocks(input);
  const expectedHeadings = ["### Variant worked example", "## Worked example"];
  const checkCli = contractFor({
    cli: "docs-check",
    commands: [familyCheckFor("docs-check")],
    causes: commonCauses,
  });

  for (const heading of expectedHeadings) {
    const label = `${input.file}|${heading}`;
    const jsonBlock = blocks.find(
      (block) => block.nearestHeading === heading && block.language === "json",
    );
    const markdownBlock = blocks.find(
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

    const wikiDir = testFolder("docs-worked-example-");
    writeFileSync(
      join(wikiDir, "family-table.json"),
      jsonBlock.content,
      "utf8",
    );
    const fullNotePath = join(wikiDir, relativeNotePath);
    mkdirSync(dirname(fullNotePath), { recursive: true });
    writeFileSync(fullNotePath, `${markdownBlock.content}\n`, "utf8");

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
