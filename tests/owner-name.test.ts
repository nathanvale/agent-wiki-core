import { describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { gitEnvironment } from "../scripts/git-environment.ts";
import { git, gitFixture } from "./support/git-fixture.ts";

const repoRoot = join(import.meta.dir, "..");
const gitTimeoutMilliseconds = 4_000;
const skippedTrackedFiles = new Set<string>(["LICENSE", "bun.lock"]);
const repairLine =
  'Repair: write "owner" or rephrase; the GitHub owner slug in URLs is allowed';

const copyrightLinePattern =
  /^Copyright\s+\(c\)\s+\d{4}(?:\s*-\s*\d{4})?\s+(.+)$/mu;
const capitalisedWordPattern = /\p{Lu}\p{L}+/gu;
const wordCharacterClass = "\\p{L}\\p{N}";
const notPrecededByWord = `(?<![${wordCharacterClass}])`;
const notFollowedByWord = `(?![${wordCharacterClass}])`;

type HolderWordsResult =
  | { readonly ok: true; readonly words: readonly [string, ...string[]] }
  | { readonly ok: false; readonly reason: string };

type OwnerNameFinding = {
  readonly file: string;
  readonly line: number;
  readonly word: string;
};

type OwnerNameScanResult =
  | { readonly ok: true; readonly findings: readonly OwnerNameFinding[] }
  | { readonly ok: false; readonly reason: string };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function parseCopyrightHolderWords(licenseText: string): HolderWordsResult {
  const lineMatch = copyrightLinePattern.exec(licenseText);
  if (lineMatch === null) {
    return {
      ok: false,
      reason:
        "LICENSE has no Copyright (c) <year> <holder> line; cannot derive copyright holder words.",
    };
  }
  const holder = (lineMatch[1] ?? "").trim();
  const uniqueWords: string[] = [];
  for (const match of holder.matchAll(capitalisedWordPattern)) {
    const word = match[0];
    if (!uniqueWords.includes(word)) {
      uniqueWords.push(word);
    }
  }
  const [first, ...rest] = uniqueWords;
  if (first === undefined) {
    return {
      ok: false,
      reason:
        "LICENSE Copyright (c) <year> <holder> line contains no capitalised holder words.",
    };
  }
  return { ok: true, words: [first, ...rest] };
}

function trackedFilesIn(root: string): readonly string[] {
  const result = Bun.spawnSync(["git", "ls-files", "-z"], {
    cwd: root,
    env: gitEnvironment(process.env),
    stdout: "pipe",
    stderr: "pipe",
    timeout: gitTimeoutMilliseconds,
    killSignal: "SIGKILL",
  });
  if (result.exitedDueToTimeout) {
    throw new Error(
      `git ls-files -z did not exit within ${String(gitTimeoutMilliseconds)} ms.`,
    );
  }
  if (result.signalCode !== undefined && result.signalCode !== null) {
    throw new Error(`git ls-files -z stopped on signal ${result.signalCode}.`);
  }
  if (result.exitCode !== 0) {
    throw new Error(
      `git ls-files -z failed (${String(result.exitCode)}): ${result.stderr.toString()}`,
    );
  }
  return result.stdout
    .toString("utf8")
    .split("\0")
    .filter((entry) => entry.length > 0);
}

function isBinaryBuffer(bytes: Uint8Array): boolean {
  const checkLength = Math.min(bytes.length, 8_192);
  for (let index = 0; index < checkLength; index += 1) {
    if (bytes[index] === 0) return true;
  }
  return false;
}

type WordPattern = {
  readonly word: string;
  readonly pattern: RegExp;
};

function scanFileForHolderWords(
  root: string,
  relativeFile: string,
  wordPatterns: readonly WordPattern[],
): readonly OwnerNameFinding[] {
  const fullPath = join(root, relativeFile);
  if (!existsSync(fullPath) || !lstatSync(fullPath).isFile()) return [];
  const rawBytes = readFileSync(fullPath);
  if (isBinaryBuffer(rawBytes)) return [];
  const findings: OwnerNameFinding[] = [];
  const lines = rawBytes.toString("utf8").split(/\r?\n/u);
  for (const [index, line] of lines.entries()) {
    const lineNumber = index + 1;
    for (const { word, pattern } of wordPatterns) {
      pattern.lastIndex = 0;
      if (pattern.test(line)) {
        findings.push({ file: relativeFile, line: lineNumber, word });
      }
    }
  }
  return findings;
}

function scanRepositoryForOwnerName(root: string): OwnerNameScanResult {
  const licensePath = join(root, "LICENSE");
  if (!existsSync(licensePath)) {
    return {
      ok: false,
      reason:
        "LICENSE file is missing; cannot read Copyright (c) <year> <holder> line.",
    };
  }
  const parsed = parseCopyrightHolderWords(readFileSync(licensePath, "utf8"));
  if (!parsed.ok) {
    return parsed;
  }
  const wordPatterns: readonly WordPattern[] = parsed.words.map((word) => ({
    word,
    pattern: new RegExp(
      `${notPrecededByWord}${escapeRegExp(word)}${notFollowedByWord}`,
      "gu",
    ),
  }));
  const findings: OwnerNameFinding[] = [];
  for (const relativeFile of trackedFilesIn(root)) {
    if (skippedTrackedFiles.has(relativeFile)) continue;
    findings.push(...scanFileForHolderWords(root, relativeFile, wordPatterns));
  }
  return { ok: true, findings };
}

function formatOwnerNameFailure(findings: readonly OwnerNameFinding[]): string {
  const lines = findings.map(
    (finding) => `${finding.file}:${String(finding.line)}: ${finding.word}`,
  );
  return `${lines.join("\n")}\n${repairLine}`;
}

function withTrackedGitFixture(
  files: Readonly<Record<string, string | Uint8Array>>,
  run: (root: string) => void,
): void {
  const root = gitFixture("owner-name-");
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = join(root, relativePath);
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content);
      git(root, "add", "--", relativePath);
    }
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("owner personal name guard", () => {
  test("no tracked text file outside LICENSE and bun.lock contains a copyright holder word", () => {
    const scan = scanRepositoryForOwnerName(repoRoot);
    expect(scan.ok, scan.ok ? "LICENSE parsed" : scan.reason).toBe(true);
    if (!scan.ok) return;
    expect(scan.findings, formatOwnerNameFailure(scan.findings)).toEqual([]);
  });

  test("fails naming the missing copyright line when LICENSE lacks Copyright (c) <year> <holder>", () => {
    const invalidLicenses: readonly string[] = [
      "MIT License\n\nNo copyright line here.\n",
      "MIT License\n\nCopyright 2026 Ada Lovelace\n",
      "MIT License\n\nCopyright (c) Ada Lovelace\n",
      "MIT License\n\nCopyright (c) 2026   \n",
      "MIT License\n\nCopyright (c) 2026 lowercase only\n",
    ];
    for (const licenseText of invalidLicenses) {
      withTrackedGitFixture(
        {
          LICENSE: licenseText,
          "notes.txt": "Nothing matching here.\n",
        },
        (root) => {
          const scan = scanRepositoryForOwnerName(root);
          expect(scan.ok).toBe(false);
          if (scan.ok) return;
          expect(scan.reason).toContain("Copyright (c) <year> <holder>");
        },
      );
    }
  });

  test("catches exact whole-word holder matches with file, line and repair line while allowing lowercase URL slugs, superstrings, skipped files and binary files", () => {
    const holderPairs: readonly (readonly [string, string])[] = [
      ["Ada", "Lovelace"],
      ["Rowan", "Kestrel"],
      ["Dorian", "Bram"],
    ];
    const delimiterWrappers: readonly ((word: string) => string)[] = [
      (word) => `approved: ${word} 11 Dec`,
      (word) => `"approved": "${word} approved"`,
      (word) => `(${word})`,
      (word) => `_${word}_`,
      (word) => `${word}_suffix`,
    ];

    for (const [first, last] of holderPairs) {
      const slug = `${first.toLowerCase()}${last.toLowerCase()}`;
      const matchLines = delimiterWrappers.map((wrap) => wrap(first));
      const cleanLines = [
        `https://github.com/${slug}/agent-wiki-core`,
        `github:${slug}/agent-cli-kernel#deadbeef`,
        `lowercase: ${first.toLowerCase()} ${last.toLowerCase()}`,
        `superstring: ${first}son pre${last}`,
      ];
      const binaryBytes = new Uint8Array([
        0x00,
        0x01,
        ...new TextEncoder().encode(`binary ${first} ${last}`),
      ]);

      withTrackedGitFixture(
        {
          LICENSE: `MIT License\n\nCopyright (c) 2026 ${first} ${last}\n`,
          "bun.lock": `github:${slug}/pkg ${first} ${last}\n`,
          "clean.md": `${cleanLines.join("\n")}\n`,
          "planted.json": `${[...cleanLines, ...matchLines, `last: ${last}`].join("\n")}\n`,
          "blob.bin": binaryBytes,
        },
        (root) => {
          const scan = scanRepositoryForOwnerName(root);
          expect(scan.ok).toBe(true);
          if (!scan.ok) return;

          const expectedFindings: OwnerNameFinding[] = [
            ...matchLines.map((_, offset) => ({
              file: "planted.json",
              line: cleanLines.length + offset + 1,
              word: first,
            })),
            {
              file: "planted.json",
              line: cleanLines.length + matchLines.length + 1,
              word: last,
            },
          ];
          expect(scan.findings).toEqual(expectedFindings);
          const failureMessage = formatOwnerNameFailure(scan.findings);
          expect(failureMessage).toContain(
            `planted.json:${String(cleanLines.length + 1)}: ${first}`,
          );
          expect(failureMessage).toContain(repairLine);
        },
      );
    }
  });
});
