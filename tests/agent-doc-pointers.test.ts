import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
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
const recordedFile = "tests/recorded-doc-pointers.json";

const recordedEntrySchema = z.object({
  file: z.string().min(1),
  line: z.number().int().positive(),
  targets: z.array(z.string().min(1)).min(1),
  scopes: z.array(z.enum(["names-in-code", "agent-doc-pointers"])).min(1),
  reason: z.string().min(1),
});

const recordedFileSchema = z.object({
  entries: z.array(recordedEntrySchema),
});

type RecordedEntry = z.infer<typeof recordedEntrySchema>;

type DocPointer = {
  readonly file: string;
  readonly line: number;
  readonly kind: "link" | "path";
  readonly target: string;
};

type PointerFinding = {
  readonly file: string;
  readonly line: number;
  readonly target: string;
  readonly message: string;
};

function readRecordedEntries(repoRoot: string): readonly RecordedEntry[] {
  const parsed = recordedFileSchema.parse(
    JSON.parse(readFileSync(join(repoRoot, recordedFile), "utf8")),
  );
  return parsed.entries.filter((entry) =>
    entry.scopes.includes("agent-doc-pointers"),
  );
}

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

function headingSlugsOf(text: string): ReadonlySet<string> {
  const slugs = new Set<string>();
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("```") || line.startsWith("~~~")) fenced = !fenced;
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

function isFenceLine(line: string): boolean {
  return line.startsWith("```") || line.startsWith("~~~");
}

function pointersInText(
  repoRoot: string,
  file: string,
  content: string,
): readonly DocPointer[] {
  const pointers: DocPointer[] = [];
  let fenced = false;
  let inOwnedBlock = false;
  for (const [index, text] of content.split(/\r?\n/).entries()) {
    if (text.startsWith("<!-- BEGIN:")) inOwnedBlock = true;
    if (text.startsWith("<!-- END:")) inOwnedBlock = false;
    if (isFenceLine(text)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    pointers.push(
      ...linePointers({ repoRoot, file, line: index + 1, text, inOwnedBlock }),
    );
  }
  return pointers;
}

function problemWith(
  repoRoot: string,
  pointer: DocPointer,
  slugCache: Map<string, ReadonlySet<string>>,
): PointerFinding | undefined {
  const [pathPart = "", anchor] = pointer.target.split("#");
  const from = dirname(join(repoRoot, pointer.file));
  const candidates =
    pointer.kind === "link"
      ? [resolve(from, pathPart === "" ? pointer.file : pathPart)]
      : [resolve(repoRoot, pathPart), resolve(from, pathPart)];
  const target = candidates.find((candidate) => existsSync(candidate));
  if (target === undefined) {
    return {
      file: pointer.file,
      line: pointer.line,
      target: pointer.target,
      message: `${pointer.file}:${String(pointer.line)} ${pointer.target} does not exist. Repair: fix the path or remove the pointer.`,
    };
  }
  if (anchor !== undefined && target.endsWith(".md")) {
    const relative = target.slice(repoRoot.length + 1);
    let slugs = slugCache.get(relative);
    if (slugs === undefined) {
      slugs = headingSlugsOf(readFileSync(target, "utf8"));
      slugCache.set(relative, slugs);
    }
    if (!slugs.has(anchor)) {
      return {
        file: pointer.file,
        line: pointer.line,
        target: pointer.target,
        message: `${pointer.file}:${String(pointer.line)} ${pointer.target} has no heading anchor #${anchor}. Repair: use a heading that exists in ${relative}.`,
      };
    }
  }
  return undefined;
}

function findingKey(file: string, line: number, target: string): string {
  return `${file}:${String(line)}:${target}`;
}

function recordedTargetsForPointerCheck(
  entry: RecordedEntry,
): readonly string[] {
  return entry.targets.filter((target) => target.includes("/"));
}

function recordedKeySet(
  entries: readonly RecordedEntry[],
): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const entry of entries) {
    for (const target of recordedTargetsForPointerCheck(entry)) {
      keys.add(findingKey(entry.file, entry.line, target));
    }
  }
  return keys;
}

function staleRecordedProblems(
  entries: readonly RecordedEntry[],
  findingKeys: ReadonlySet<string>,
): string[] {
  const problems: string[] = [];
  for (const entry of entries) {
    for (const target of recordedTargetsForPointerCheck(entry)) {
      if (!findingKeys.has(findingKey(entry.file, entry.line, target))) {
        problems.push(
          `${entry.file}:${String(entry.line)} recorded miss ${target} no longer fails in agent-doc-pointers. Repair: remove ${target} from ${recordedFile}.`,
        );
      }
    }
  }
  return problems;
}

function evaluatePointers(options: {
  readonly repoRoot: string;
  readonly pointers: readonly DocPointer[];
  readonly recorded: readonly RecordedEntry[];
}): readonly string[] {
  const slugCache = new Map<string, ReadonlySet<string>>();
  const findings = options.pointers.flatMap((pointer) => {
    const finding = problemWith(options.repoRoot, pointer, slugCache);
    return finding === undefined ? [] : [finding];
  });
  const recordedKeys = recordedKeySet(options.recorded);
  const findingKeys = new Set(
    findings.map((finding) =>
      findingKey(finding.file, finding.line, finding.target),
    ),
  );
  const unrecorded = findings
    .filter(
      (finding) =>
        !recordedKeys.has(
          findingKey(finding.file, finding.line, finding.target),
        ),
    )
    .map((finding) => finding.message);
  return [
    ...unrecorded,
    ...staleRecordedProblems(options.recorded, findingKeys),
  ];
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
    const recorded = readRecordedEntries(root);
    expect(evaluatePointers({ repoRoot: root, pointers, recorded })).toEqual(
      [],
    );
  });

  test("positive control: known-good link and backticked file anchor pass", () => {
    const sample = [
      "See [glossary map](GLOSSARY-MAP.md).",
      "Read `docs/agents/issue-tracker.md#wayfinding-operations`.",
    ].join("\n");
    const pointers = pointersInText(root, "AGENTS.md", sample);
    expect(pointers).toHaveLength(2);
    expect(
      evaluatePointers({ repoRoot: root, pointers, recorded: [] }),
    ).toEqual([]);
  });

  test("class check: skips Marked blocks, fences and consumer wiki paths while refusing broken links, anchors, paths and stale recorded entries", () => {
    const skippedDoc = [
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
        file: "docs/agents/domain.md",
        text: "Stale path `src/nope/missing.ts`.",
        expected: "docs/agents/domain.md:1 src/nope/missing.ts does not exist.",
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
      "CODING_STANDARDS.md:55 recorded miss tests/template/bootstrap no longer fails in agent-doc-pointers.",
    );
    expect(staleProblems[0]).toContain("Repair:");
  });
});
