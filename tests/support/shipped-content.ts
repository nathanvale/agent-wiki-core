import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { collectFilesRecursively, compareCodeUnits } from "./files.ts";
import { git } from "./git-fixture.ts";
import { testFolder } from "./test-folder.ts";

export const shippedContentPaths: readonly string[] = [
  "skills",
  "README.md",
  "AGENTS.md",
  "GLOSSARY.md",
  "GLOSSARY-MAP.md",
  "docs",
  "examples",
  ".changeset",
  ".github",
];

const reservedEmailDomains: readonly string[] = [
  "example.com",
  "example.org",
  "example.net",
];

const reservedEmailSuffixes: readonly string[] = [
  ".example",
  ".invalid",
  ".test",
  ".localhost",
];

const wordCharacterClass = "\\p{L}\\p{N}";
const notPrecededByWord = `(?<![${wordCharacterClass}])`;
const notFollowedByWord = `(?![${wordCharacterClass}])`;

const emailPattern = new RegExp(
  `${notPrecededByWord}[A-Za-z0-9][A-Za-z0-9._%+-]*@([A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+)${notFollowedByWord}`,
  "gu",
);
const tildeHomePathPattern = new RegExp(
  `(?<![${wordCharacterClass}./])~/(?:[^\\s)"'\`<>\\]*~_]|_(?=[${wordCharacterClass}]))*`,
  "gu",
);
const homePathPatterns: readonly RegExp[] = [
  /\/Users\/[A-Za-z0-9._-]+/g,
  /\/home\/[A-Za-z0-9._-]+/g,
  /C:\\Users\\[^\s"'`<>)]*/gi,
  tildeHomePathPattern,
];

type AllowEntry = {
  readonly file: string;
  readonly match: string;
  readonly reason: string;
};

export type ShippedContentFinding = {
  readonly file: string;
  readonly line: number;
  readonly kind: "email" | "home-path" | "author-name";
  readonly match: string;
};

type ScanResult = {
  readonly files: readonly string[];
  readonly findings: readonly ShippedContentFinding[];
};

const allowedShippedContentMatches: readonly AllowEntry[] = [
  {
    file: "examples/agent-guard/README.md",
    match: "~/",
    reason: "documents the hook expanding a bare leading ~/, not a home path",
  },
  {
    file: "examples/agent-guard/claude-pre-tool-use.ts",
    match: "~/",
    reason: "the hook's own check for a bare leading ~/, not a home path",
  },
  {
    file: ".changeset/config.json",
    match: "config@4.0.1",
    reason:
      "the Changesets schema address names a package version, not an email",
  },
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function wholeWordRegExp(word: string): RegExp {
  return new RegExp(
    `${notPrecededByWord}${escapeRegExp(word)}${notFollowedByWord}`,
    "gu",
  );
}

function isReservedEmailDomain(domain: string): boolean {
  const lower = domain.toLowerCase();
  return (
    reservedEmailDomains.some(
      (reserved) => lower === reserved || lower.endsWith(`.${reserved}`),
    ) || reservedEmailSuffixes.some((suffix) => lower.endsWith(suffix))
  );
}

export function authorWordsFromNames(names: readonly string[]): string[] {
  const words = new Set<string>();
  for (const rawName of names) {
    const name = rawName.trim();
    if (name === "" || name === "GitHub" || name.endsWith("[bot]")) continue;
    for (const match of name.matchAll(/\p{L}{3,}/gu)) {
      words.add(match[0]);
    }
  }
  return [...words].sort(compareCodeUnits);
}

export function commitAuthorWords(root: string): string[] {
  return authorWordsFromNames(git(root, "log", "--format=%an").split("\n"));
}

function collectShippedFiles(root: string): string[] {
  const files: string[] = [];
  for (const relativeEntry of shippedContentPaths) {
    const fullPath = join(root, relativeEntry);
    if (!existsSync(fullPath)) continue;
    const stats = lstatSync(fullPath);
    if (stats.isDirectory()) {
      files.push(...collectFilesRecursively(root, relativeEntry));
    } else if (stats.isFile()) {
      files.push(relativeEntry.split(sep).join("/"));
    }
  }
  return files;
}

function emailFindings(
  file: string,
  lineNumber: number,
  line: string,
): ShippedContentFinding[] {
  const findings: ShippedContentFinding[] = [];
  for (const match of line.matchAll(emailPattern)) {
    const domain = match[1] ?? "";
    if (!isReservedEmailDomain(domain)) {
      findings.push({
        file,
        line: lineNumber,
        kind: "email",
        match: match[0],
      });
    }
  }
  return findings;
}

function patternFindings(
  file: string,
  lineNumber: number,
  line: string,
  kind: "home-path" | "author-name",
  patterns: readonly RegExp[],
): ShippedContentFinding[] {
  const findings: ShippedContentFinding[] = [];
  for (const pattern of patterns) {
    for (const match of line.matchAll(pattern)) {
      findings.push({ file, line: lineNumber, kind, match: match[0] });
    }
  }
  return findings;
}

function isAllowed(
  finding: ShippedContentFinding,
  allowList: readonly AllowEntry[],
): boolean {
  return allowList.some(
    (entry) => entry.file === finding.file && entry.match === finding.match,
  );
}

export function scanShippedContent(
  root: string,
  authorWords: readonly string[],
  allowList: readonly AllowEntry[] = allowedShippedContentMatches,
): ScanResult {
  const files = collectShippedFiles(root);
  const authorPatterns = authorWords.map(wholeWordRegExp);
  const findings: ShippedContentFinding[] = [];
  for (const file of files) {
    const lines = readFileSync(join(root, file), "utf8").split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      const lineNumber = index + 1;
      const lineFindings = [
        ...emailFindings(file, lineNumber, line),
        ...patternFindings(
          file,
          lineNumber,
          line,
          "home-path",
          homePathPatterns,
        ),
        ...patternFindings(
          file,
          lineNumber,
          line,
          "author-name",
          authorPatterns,
        ),
      ];
      for (const finding of lineFindings) {
        if (!isAllowed(finding, allowList)) {
          findings.push(finding);
        }
      }
    }
  }
  return { files, findings };
}

export function formatFinding(finding: ShippedContentFinding): string {
  return `${finding.file}:${finding.line} [${finding.kind}] ${finding.match}`;
}

export function withShippedFixture(
  files: Readonly<Record<string, string>>,
  run: (root: string) => void,
): void {
  const root = testFolder("shipped-content-");
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const target = join(root, relativePath);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, "utf8");
    }
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
