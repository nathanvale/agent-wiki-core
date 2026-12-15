import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  type DocPointerFailure,
  type RecordedDocPointerEntry,
  readRecordedDocPointers,
  reconcileRecordedDocPointers,
} from "./support/recorded-doc-pointers.ts";
import { root } from "./support/wiki.ts";

const agentDocGlobs = [
  "AGENTS.md",
  "CODING_STANDARDS.md",
  "GLOSSARY.md",
  "GLOSSARY-MAP.md",
  "docs/**/*.md",
  ".agents/skills/maintain-agent-wiki-core/**/*.md",
] as const;

const consumerWikiPrefixes = ["wiki/", "templates/"] as const;
const linkPattern = /(?<!!)\[[^\]]*\]\(([^)\s]+)\)/g;
const backtickPattern = /`([^`\n]+)`/g;
const pathShape = /^[\w.@-]+(?:\/[\w.@-]+)+\/?(?:#[\w-]+)?$/;
const rootAnchorShape = /^[\w.-]+\.md#[\w-]+$/;
const beginBlockPattern = /^<!--\s*BEGIN:([^\s>]+)\s*-->$/;
const endBlockPattern = /^<!--\s*END:([^\s>]+)\s*-->$/;

type DocPointer = {
  readonly file: string;
  readonly line: number;
  readonly kind: "link" | "path";
  readonly target: string;
};

function listAgentDocs(repoRoot: string): readonly string[] {
  const found = new Set<string>();
  for (const pattern of agentDocGlobs) {
    for (const match of new Bun.Glob(pattern).scanSync({ cwd: repoRoot })) {
      found.add(match);
    }
  }
  return [...found].sort();
}

function slugOf(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/`/g, "")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

function isFenceLine(line: string): boolean {
  return line.startsWith("```") || line.startsWith("~~~");
}

function headingSlugsOf(text: string): ReadonlySet<string> {
  const slugs = new Set<string>();
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (isFenceLine(line)) fenced = !fenced;
    const heading = /^#{1,6}\s+(.*?)\s*#*$/.exec(line);
    if (!fenced && heading?.[1] !== undefined) slugs.add(slugOf(heading[1]));
  }
  return slugs;
}

function linkTargets(text: string): readonly string[] {
  return [...text.matchAll(linkPattern)]
    .map((match) => match[1] ?? "")
    .filter((target) => !/^(?:[a-z]+:|\/\/|#\^)/i.test(target));
}

function isConsumerWikiPath(target: string): boolean {
  return consumerWikiPrefixes.some((prefix) => target.startsWith(prefix));
}

function isRepositoryPath(repoRoot: string, target: string): boolean {
  if (isConsumerWikiPath(target)) return false;
  if (rootAnchorShape.test(target)) return true;
  const firstSegment = target.split("/")[0] ?? "";
  return (
    pathShape.test(target) &&
    firstSegment !== "." &&
    firstSegment !== ".." &&
    existsSync(join(repoRoot, firstSegment))
  );
}

function pathTargets(repoRoot: string, text: string): readonly string[] {
  return [...text.replace(linkPattern, "").matchAll(backtickPattern)]
    .map((match) => match[1] ?? "")
    .filter((target) => isRepositoryPath(repoRoot, target));
}

function isSkippedBlockName(name: string): boolean {
  return (
    name.startsWith("agent-repo-template-") || name === "turborepo-agent-rules"
  );
}

function skippedBlockLines(lines: readonly string[]): ReadonlySet<number> {
  const skipped = new Set<number>();
  let index = 0;
  while (index < lines.length) {
    const match = beginBlockPattern.exec((lines[index] ?? "").trim());
    const name = match?.[1];
    if (name !== undefined && isSkippedBlockName(name)) {
      const endIndex = lines.findIndex((line, candidate) => {
        if (candidate <= index) return false;
        const close = endBlockPattern.exec(line.trim());
        return close?.[1] === name;
      });
      if (endIndex !== -1) {
        for (let lineIndex = index; lineIndex <= endIndex; lineIndex += 1) {
          skipped.add(lineIndex);
        }
        index = endIndex + 1;
        continue;
      }
    }
    index += 1;
  }
  return skipped;
}

function linePointers(options: {
  readonly repoRoot: string;
  readonly file: string;
  readonly line: number;
  readonly text: string;
  readonly inOwnedBlock: boolean;
}): readonly DocPointer[] {
  const links: DocPointer[] = linkTargets(options.text).map((target) => ({
    file: options.file,
    line: options.line,
    kind: "link",
    target,
  }));
  if (options.inOwnedBlock) return links;
  const paths: DocPointer[] = pathTargets(options.repoRoot, options.text).map(
    (target) => ({
      file: options.file,
      line: options.line,
      kind: "path",
      target,
    }),
  );
  return [...links, ...paths];
}

function pointersInText(
  repoRoot: string,
  file: string,
  content: string,
): readonly DocPointer[] {
  const lines = content.split(/\r?\n/);
  const ownedLines = skippedBlockLines(lines);
  const pointers: DocPointer[] = [];
  let fenced = false;
  for (const [index, text] of lines.entries()) {
    if (isFenceLine(text)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    pointers.push(
      ...linePointers({
        repoRoot,
        file,
        line: index + 1,
        text,
        inOwnedBlock: ownedLines.has(index),
      }),
    );
  }
  return pointers;
}

function insideRoot(realRoot: string, candidate: string): string | undefined {
  if (!existsSync(candidate)) return undefined;
  const realTarget = realpathSync(candidate);
  const rel = relative(realRoot, realTarget);
  if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
  return realTarget;
}

function problemWith(
  realRoot: string,
  pointer: DocPointer,
  slugCache: Map<string, ReadonlySet<string>>,
): DocPointerFailure | undefined {
  const [pathPart = "", anchor] = pointer.target.split("#");
  const from = dirname(join(realRoot, pointer.file));
  const candidates =
    pointer.kind === "link"
      ? [
          pathPart === ""
            ? resolve(realRoot, pointer.file)
            : resolve(from, pathPart),
        ]
      : [resolve(realRoot, pathPart), resolve(from, pathPart)];
  const target = candidates
    .map((candidate) => insideRoot(realRoot, candidate))
    .find((resolved) => resolved !== undefined);
  if (target === undefined) {
    return {
      file: pointer.file,
      line: pointer.line,
      target: pointer.target,
      message: `${pointer.file}:${String(pointer.line)} ${pointer.target} does not exist. Repair: fix the path or remove the pointer.`,
    };
  }
  if (anchor !== undefined && target.endsWith(".md")) {
    const rel = relative(realRoot, target);
    let slugs = slugCache.get(rel);
    if (slugs === undefined) {
      slugs = headingSlugsOf(readFileSync(target, "utf8"));
      slugCache.set(rel, slugs);
    }
    if (!slugs.has(anchor)) {
      return {
        file: pointer.file,
        line: pointer.line,
        target: pointer.target,
        message: `${pointer.file}:${String(pointer.line)} ${pointer.target} has no heading anchor #${anchor}. Repair: use a heading that exists in ${rel}.`,
      };
    }
  }
  return undefined;
}

function evaluatePointers(options: {
  readonly repoRoot: string;
  readonly pointers: readonly DocPointer[];
  readonly recorded: readonly RecordedDocPointerEntry[];
}): readonly string[] {
  const realRoot = realpathSync(options.repoRoot);
  const slugCache = new Map<string, ReadonlySet<string>>();
  const findings = options.pointers.flatMap((pointer) => {
    const finding = problemWith(realRoot, pointer, slugCache);
    return finding === undefined ? [] : [finding];
  });
  return reconcileRecordedDocPointers({
    scope: "agent-doc-pointers",
    findings,
    recorded: options.recorded,
  });
}

describe("agent doc pointers", () => {
  test("every relative link, anchor and backticked path in agent-facing docs resolves, apart from active recorded misses", () => {
    const files = listAgentDocs(root);
    expect(files).toContain("AGENTS.md");
    expect(files).toContain("CODING_STANDARDS.md");
    expect(files).toContain(".agents/skills/maintain-agent-wiki-core/SKILL.md");
    const pointers = files.flatMap((file) =>
      pointersInText(root, file, readFileSync(join(root, file), "utf8")),
    );
    expect(pointers.length).toBeGreaterThan(50);
    const recorded = readRecordedDocPointers(root, "agent-doc-pointers");
    expect(evaluatePointers({ repoRoot: root, pointers, recorded })).toEqual(
      [],
    );
  });

  test("positive control: known-good link and backticked file anchor pass", () => {
    const sample = [
      "See [glossary map](GLOSSARY-MAP.md).",
      "Read `docs/agents/issue-tracker.md#wayfinding-operations`.",
      "Read `AGENTS.md#words`.",
    ].join("\n");
    const pointers = pointersInText(root, "AGENTS.md", sample);
    expect(pointers).toHaveLength(3);
    expect(
      evaluatePointers({ repoRoot: root, pointers, recorded: [] }),
    ).toEqual([]);
    const subdirSameFile = pointersInText(
      root,
      "docs/agents/issue-tracker.md",
      "Jump to [wayfinding](#wayfinding-operations).",
    );
    expect(subdirSameFile).toHaveLength(1);
    expect(
      evaluatePointers({
        repoRoot: root,
        pointers: subdirSameFile,
        recorded: [],
      }),
    ).toEqual([]);
  });

  test("class check: skips closed template and turbo blocks, fences and consumer wiki paths while refusing broken links, anchors, paths, unclosed or repo-owned blocks, and stale recorded entries", () => {
    const skippedDoc = [
      "<!-- BEGIN:agent-repo-template-check-routes -->",
      "Read `src/nope/template-only.ts` inside a closed template block.",
      "<!-- END:agent-repo-template-check-routes -->",
      "<!-- BEGIN:turborepo-agent-rules -->",
      "Read `docs/README.md` inside turbo.",
      "<!-- END:turborepo-agent-rules -->",
      "```md",
      "[broken](docs/does-not-exist.md) `src/nope/missing.ts`",
      "```",
      "Consumer paths `wiki/people/ada.md` and `templates/person.md` stay consumer-owned.",
    ].join("\n");
    expect(
      evaluatePointers({
        repoRoot: root,
        pointers: pointersInText(root, "AGENTS.md", skippedDoc),
        recorded: [],
      }),
    ).toEqual([]);

    const badDocs = [
      {
        file: "docs/agents/domain.md",
        text: "Broken [link](../../NOPE.md).",
        expected: "docs/agents/domain.md:1 ../../NOPE.md does not exist.",
      },
      {
        file: "AGENTS.md",
        text: "Bad anchor `docs/agents/issue-tracker.md#missing-heading`.",
        expected:
          "AGENTS.md:1 docs/agents/issue-tracker.md#missing-heading has no heading anchor #missing-heading.",
      },
      {
        file: "docs/agents/triage-labels.md",
        text: "Bad link [anchor](issue-tracker.md#missing-heading).",
        expected:
          "docs/agents/triage-labels.md:1 issue-tracker.md#missing-heading has no heading anchor #missing-heading.",
      },
      {
        file: "AGENTS.md",
        text: "Bad root anchor `AGENTS.md#missing-root-heading`.",
        expected:
          "AGENTS.md:1 AGENTS.md#missing-root-heading has no heading anchor #missing-root-heading.",
      },
      {
        file: "docs/agents/issue-tracker.md",
        text: "Bad same-file [anchor](#missing-same-file).",
        expected:
          "docs/agents/issue-tracker.md:1 #missing-same-file has no heading anchor #missing-same-file.",
      },
      {
        file: "docs/agents/domain.md",
        text: "Stale path `src/nope/missing.ts`.",
        expected: "docs/agents/domain.md:1 src/nope/missing.ts does not exist.",
      },
      {
        file: "docs/agents/domain.md",
        text: [
          "<!-- BEGIN:wiki-core-own-block -->",
          "Stale path `src/nope/own-block.ts`.",
          "<!-- END:wiki-core-own-block -->",
        ].join("\n"),
        expected:
          "docs/agents/domain.md:2 src/nope/own-block.ts does not exist.",
      },
      {
        file: "docs/agents/domain.md",
        text: [
          "<!-- BEGIN:agent-repo-template-unclosed -->",
          "Stale path `src/nope/unclosed-block.ts`.",
        ].join("\n"),
        expected:
          "docs/agents/domain.md:2 src/nope/unclosed-block.ts does not exist.",
      },
      {
        file: "docs/agents/domain.md",
        text: "Misspelt root anchor `CODING_STANDARD.md#comments`.",
        expected:
          "docs/agents/domain.md:1 CODING_STANDARD.md#comments does not exist.",
      },
    ];
    for (const badDoc of badDocs) {
      const problems = evaluatePointers({
        repoRoot: root,
        pointers: pointersInText(root, badDoc.file, badDoc.text),
        recorded: [],
      });
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain(badDoc.expected);
      expect(problems[0]).toContain("Repair:");
    }

    const staleProblems = evaluatePointers({
      repoRoot: root,
      pointers: [],
      recorded: [
        {
          file: "CODING_STANDARDS.md",
          line: 55,
          targets: ["tests/template/bootstrap"],
          scopes: ["agent-doc-pointers"],
          reason: "repaired miss",
        },
      ],
    });
    expect(staleProblems).toHaveLength(1);
    expect(staleProblems[0]).toContain(
      "CODING_STANDARDS.md:55 recorded miss tests/template/bootstrap no longer matches in agent-doc-pointers (removed, repaired or moved).",
    );
    expect(staleProblems[0]).toContain("Repair: update or delete");
  });
});
