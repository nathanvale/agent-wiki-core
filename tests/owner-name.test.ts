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
import { git, gitFixture } from "./support/git-fixture.ts";
import { wholeWordRegExp } from "./support/shipped-content.ts";

const repoRoot = join(import.meta.dir, "..");
const skippedTrackedFiles = new Set<string>(["LICENSE", "bun.lock"]);
const repairLine =
  'Repair: write "owner" or rephrase; the GitHub owner slug in URLs is allowed';

const copyrightLinePattern =
  /^Copyright[ \t]+\(c\)[ \t]+\d{4}(?:[ \t]*-[ \t]*\d{4})?[ \t]+(\S.*)$/mu;
const capitalisedWordPattern = /\p{Lu}\p{L}+/gu;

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
  return git(root, "ls-files", "-z")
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
    pattern: wholeWordRegExp(word),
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

  const missingLineCases: readonly (readonly [string, string])[] = [
    ["no copyright line", "MIT License\n\nNo copyright line here.\n"],
    ["missing (c) marker", "MIT License\n\nCopyright 2026 Ada Lovelace\n"],
    ["missing year", "MIT License\n\nCopyright (c) Ada Lovelace\n"],
    ["trailing spaces only", "MIT License\n\nCopyright (c) 2026   \n"],
    [
      "blank line before next paragraph",
      "MIT License\n\nCopyright (c) 2026\n\nPermission is hereby granted\n",
    ],
    [
      "newline before (c) marker",
      "MIT License\n\nCopyright\n(c) 2026 Ada Lovelace\n",
    ],
    [
      "newline before year",
      "MIT License\n\nCopyright (c)\n2026 Ada Lovelace\n",
    ],
    [
      "newline inside year range",
      "MIT License\n\nCopyright (c) 2026\n- 2027 Ada Lovelace\n",
    ],
  ];

  test.each(missingLineCases)(
    "fails naming the missing copyright line when LICENSE lacks a single-line Copyright (c) <year> <holder> (%s)",
    (_label, licenseText) => {
      withTrackedGitFixture(
        {
          LICENSE: licenseText,
          "notes.txt": "Nothing matching here.\n",
        },
        (root) => {
          const scan = scanRepositoryForOwnerName(root);
          expect(scan.ok).toBe(false);
          if (scan.ok) return;
          expect(scan.reason).toBe(
            "LICENSE has no Copyright (c) <year> <holder> line; cannot derive copyright holder words.",
          );
        },
      );
    },
  );

  test("fails naming no capitalised holder words when LICENSE holder has none", () => {
    withTrackedGitFixture(
      {
        LICENSE: "MIT License\n\nCopyright (c) 2026 lowercase only\n",
        "notes.txt": "Nothing matching here.\n",
      },
      (root) => {
        const scan = scanRepositoryForOwnerName(root);
        expect(scan.ok).toBe(false);
        if (scan.ok) return;
        expect(scan.reason).toBe(
          "LICENSE Copyright (c) <year> <holder> line contains no capitalised holder words.",
        );
      },
    );
  });

  test("fails naming the missing LICENSE file when LICENSE is absent", () => {
    withTrackedGitFixture(
      {
        "notes.txt": "Nothing matching here.\n",
      },
      (root) => {
        const scan = scanRepositoryForOwnerName(root);
        expect(scan.ok).toBe(false);
        if (scan.ok) return;
        expect(scan.reason).toBe(
          "LICENSE file is missing; cannot read Copyright (c) <year> <holder> line.",
        );
      },
    );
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
