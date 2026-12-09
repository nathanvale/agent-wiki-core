import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseJsonRecord,
  readObject,
  readRecordArray,
  readString,
  readStringArray,
} from "./support/json.ts";
import { root } from "./support/wiki.ts";

const fullSkillPath = join(root, "skills", "wiki", "SKILL.md");
const privacyAndRepairPath = join(
  root,
  "skills",
  "wiki",
  "references",
  "privacy-and-repair.md",
);
const publicSurfacePath = join(root, "recorded-surface.json");
const claudeSettingsPath = join(
  root,
  "examples",
  "agent-guard",
  "claude-settings.json",
);
const preCommitScriptPath = join(root, "examples", "agent-guard", "pre-commit");

const expectedHarnessMarkersOracle: readonly string[] = [
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "ANTIGRAVITY_AGENT",
  "CODEX_SANDBOX",
  "CODEX_THREAD_ID",
];

const avoidedPhrasesOracle: readonly string[] = [
  "write lock",
  "locked section",
  "protected block",
  "managed block",
  "agent block",
  "max level",
  "privacy cap",
  "level ceiling",
  "strictest entry",
  "private entry",
  "hash chain",
  "digest chain",
  "hidden row",
  "masked row",
  "redacted row",
  "row checksum",
  "row fingerprint",
  "row signature",
];

function readPrivacyAndRepairPage(): string {
  expect(existsSync(privacyAndRepairPath)).toBe(true);
  return readFileSync(privacyAndRepairPath, "utf8");
}

function namedRoutes(body: string): string[] {
  const found = new Set<string>();
  for (const match of body.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1] ?? "";
    if (token !== "" && !token.startsWith("-")) {
      found.add(token);
    }
  }
  return [...found].toSorted();
}

function referencedFiles(body: string): string[] {
  const found: string[] = [];
  for (const match of body.matchAll(/\[[^\]]+\]\((references\/[^)\s]+)\)/g)) {
    const target = match[1] ?? "";
    if (target !== "") {
      found.push(target);
    }
  }
  return found;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readShippedClaudeCommand(): string {
  const settings = parseJsonRecord(
    readFileSync(claudeSettingsPath, "utf8"),
    "examples/agent-guard/claude-settings.json",
  );
  const hooks = readObject(
    settings["hooks"],
    "claude-settings.hooks",
    (record) => record,
  );
  const commands = readRecordArray(
    hooks["PreToolUse"],
    "claude-settings.hooks.PreToolUse",
    (entry, entryPath) => {
      const hookCommands = readRecordArray(
        entry["hooks"],
        `${entryPath}.hooks`,
        (hook, hookPath) => readString(hook["command"], `${hookPath}.command`),
      );
      return hookCommands[0] ?? "";
    },
  );
  return commands[0] ?? "";
}

function readPreCommitExecLine(): string {
  const lines = readFileSync(preCommitScriptPath, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  return lines.at(-1) ?? "";
}

describe("spec Q ticket 1: wiki skill privacy and repair reference", () => {
  test("SKILL.md step 2 states agent-guard finality and shell-bypass rule while keeping namedRoutes unchanged", () => {
    const skillText = readFileSync(fullSkillPath, "utf8");
    const body = skillText.replace(/^---\n[\s\S]*?\n---\n/, "");
    const steps = body.split("\n").filter((line) => /^\d+\.\s+/.test(line));
    const step2 = steps[1] ?? "";

    expect(step2).toContain(
      "A refusal from the agent guard is final; writing the file through a shell or any other tool is the same breach.",
    );
    expect(namedRoutes(body)).toEqual([
      "family list --wiki",
      "note check",
      "note create",
      "note file",
    ]);
    expect(referencedFiles(body).at(-1)).toBe(
      "references/privacy-and-repair.md",
    );
  });

  test("covers note seals, exact finding repairs, and weekly-log row seals", () => {
    const page = readPrivacyAndRepairPage();
    const requiredTokens = [
      "Seal",
      "Sealed block",
      "Block entry",
      "family check",
      "seal-broken",
      "seal-missing",
      "chapter apply --repair",
      "chapter apply --draft",
      "Row seal",
      "Seal chain",
      "seal-malformed",
      "git diff",
      "git restore",
      "correction",
      "weekly-log apply",
    ];
    for (const token of requiredTokens) {
      expect(page).toContain(token);
    }

    const requiredPatterns: readonly RegExp[] = [
      /never edit a note or weekly log directly/i,
      /chapter apply --repair[^\n.]*no `?--draft`?/i,
      /never-approved chapter[^\n.]*chapter apply --draft/i,
      /stops? and hands? off to the owner/i,
      /git restore[^\n.]*drops rows appended since the last commit/i,
    ];
    for (const pattern of requiredPatterns) {
      expect(page).toMatch(pattern);
    }
    expect(page).not.toMatch(
      /chapter apply --repair[^\n.]*(?:takes|requires|uses)\s+(?:a\s+)?`?--draft`?/i,
    );
  });

  test("covers Spec M privacy levels, locked storage, and link guard", () => {
    const page = readPrivacyAndRepairPage();
    const requiredTokens = [
      "Wiki highest level",
      "relationship.highestLevel",
      "normal",
      "high",
      "strictest",
      "level-above-wiki",
      "Withheld row",
      "row-withheld",
      "Strictest note",
      "Locked storage",
      "Cross-note link",
      "Link guard",
      "Released form",
      "Unavailable placeholder",
    ];
    for (const token of requiredTokens) {
      expect(page).toContain(token);
    }
    expect(page).toMatch(/default(?:s|ing)?\s+(?:to\s+)?`?high`?/i);
    expect(page).toMatch(/no shipped note surface writes a strictest note/i);
  });

  test("covers commit blockers, harness markers, Bun requirement, install lines, and guard limits", () => {
    const page = readPrivacyAndRepairPage();
    const claudeCommand = readShippedClaudeCommand();
    const preCommitLine = readPreCommitExecLine();
    const requiredTokens = [
      ...expectedHarnessMarkersOracle,
      "WIKI_COMMAND_WRITE",
      "note check",
      "family check",
      "1.1+",
      "1.4.5",
      "examples/agent-guard/README.md",
      "examples/agent-guard/pre-commit",
      "pre-commit.ts",
      JSON.stringify(claudeCommand),
      preCommitLine,
      "git commit --no-verify",
      "bunfig.toml",
      "preload",
      ".git/hooks/pre-commit",
      ".claude/settings.json",
    ];
    for (const token of requiredTokens) {
      expect(page).toContain(token);
    }

    const requiredLimitPatterns: readonly RegExp[] = [
      /shell redirects?/i,
      /unhooked harness/i,
      /WIKI_COMMAND_WRITE[^\n.]*agent'?s shell/i,
      /hand-kept text/i,
      /My notes/i,
      /no seal/i,
    ];
    for (const pattern of requiredLimitPatterns) {
      expect(page).toMatch(pattern);
    }
  });

  test("keeps glossary hygiene, zero em or en dashes, and records privacy-and-repair in recorded-surface.json", () => {
    const page = readPrivacyAndRepairPage();
    expect(page).not.toMatch(/[\u2013\u2014]/);

    const avoidedHits = avoidedPhrasesOracle.filter((phrase) =>
      new RegExp(`\\b${escapeRegExp(phrase)}\\b`, "i").test(page),
    );
    expect(avoidedHits).toEqual([]);

    const unqualifiedGuardHits = [
      ...page.matchAll(/(?<!(?:agent|consumer|link)[\s-])\bguard\b/gi),
    ].map((match) => match[0]);
    expect(unqualifiedGuardHits).toEqual([]);

    const surface = parseJsonRecord(
      readFileSync(publicSurfacePath, "utf8"),
      "recorded-surface.json",
    );
    const skills = readStringArray(surface["skills"], "public-surface.skills");
    expect(skills).toContain("skills/wiki/references/privacy-and-repair.md");
  });
});
