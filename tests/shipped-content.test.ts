import { expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gitTimeoutMilliseconds } from "./support/git-command.ts";
import { git, gitFixture } from "./support/git-fixture.ts";
import {
  authorWordsFromNames,
  commitAuthorWords,
  formatFinding,
  scanShippedContent,
  type ShippedContentFinding,
  shippedContentPaths,
  withShippedFixture,
} from "./support/shipped-content.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const repoRoot = join(import.meta.dir, "..");

test("shipped content in this repository contains no personal email, home path or commit author name", () => {
  const authorWords = commitAuthorWords(repoRoot);
  expect(authorWords.length).toBeGreaterThan(0);

  const result = scanShippedContent(repoRoot, authorWords);
  expect(result.files).toContain("GLOSSARY.md");
  expect(result.files).toContain("GLOSSARY-MAP.md");
  expect(result.files).toContain("README.md");
  expect(result.files).toContain("AGENTS.md");
  expect(result.files).toContain("examples/families.json");
  expect(result.files).toContain("examples/ingestion/people-list.json");
  expect(result.files).toContain("examples/ingestion/party-key-secret.ts");
  expect(result.files).toContain("examples/ingestion/party-key-prompt.ts");
  expect(result.files).toContain("examples/ingestion/chat-connector.ts");
  expect(result.files).toContain("examples/ingestion/chat-fixture.json");
  expect(result.files).toContain(
    "skills/wiki/references/ingestion-and-connectors.md",
  );
  expect(result.files).toContain("examples/relationship/label-words.json");
  expect(result.files).toContain("examples/relationship/tone-words.json");
  expect(result.files).toContain(".changeset/config.json");
  expect(result.files).toContain(".github/workflows/ci.yml");
  expect(result.files.some((file) => file.startsWith("skills/"))).toBe(true);
  expect(result.files.some((file) => file.startsWith("docs/"))).toBe(true);
  expect(result.findings.map(formatFinding)).toEqual([]);
});

test("refuses a planted non-reserved email, home paths and a commit author's first name with file and line", () => {
  const authorWords = commitAuthorWords(repoRoot);
  const firstAuthorWord = authorWords[0];
  expect(firstAuthorWord).toBeDefined();

  const macHomePath = ["", "Users", "someone", "notes"].join("/");
  const linuxHomePath = ["", "home", "someone", "notes"].join("/");
  const tildeHomePath = "~/notes";
  const windowsHomePath = "C:\\Users\\someone\\";

  withShippedFixture(
    {
      "GLOSSARY.md": [
        "# Glossary",
        "Contact person@personal-domain.org for details.",
        `mac path: ${macHomePath}`,
        `linux path: ${linuxHomePath}`,
        `tilde path: ${tildeHomePath}`,
        `windows path: ${windowsHomePath}`,
        `Author mention: ${firstAuthorWord ?? ""}`,
      ].join("\n"),
    },
    (root) => {
      const result = scanShippedContent(root, authorWords);
      expect(result.findings).toEqual([
        {
          file: "GLOSSARY.md",
          line: 2,
          kind: "email",
          match: "person@personal-domain.org",
        },
        {
          file: "GLOSSARY.md",
          line: 3,
          kind: "home-path",
          match: ["", "Users", "someone"].join("/"),
        },
        {
          file: "GLOSSARY.md",
          line: 4,
          kind: "home-path",
          match: ["", "home", "someone"].join("/"),
        },
        {
          file: "GLOSSARY.md",
          line: 5,
          kind: "home-path",
          match: "~/notes",
        },
        {
          file: "GLOSSARY.md",
          line: 6,
          kind: "home-path",
          match: "C:\\Users\\someone\\",
        },
        {
          file: "GLOSSARY.md",
          line: 7,
          kind: "author-name",
          match: firstAuthorWord ?? "",
        },
      ]);
    },
  );
});

test("allows reserved email domains and the word GitHub", () => {
  withShippedFixture(
    {
      "GLOSSARY.md": [
        "Hosted on GitHub.",
        "Emails: a@example.com b@example.org c@example.net",
        "More: d@sub.example e@host.invalid f@host.test g@host.localhost",
      ].join("\n"),
    },
    (root) => {
      const authorWords = authorWordsFromNames([
        "GitHub",
        "dependabot[bot]",
        "Renovate[bot]",
        "Ada Lovelace",
      ]);
      expect(authorWords).toEqual(["Ada", "Lovelace"]);
      const result = scanShippedContent(root, authorWords);
      expect(result.findings).toEqual([]);
    },
  );
});

test(
  "matches author name words case-sensitively and ignores short words and bots from git log",
  () => {
    const root = gitFixture("shipped-authors-");
    const commits: readonly (readonly [string, string, string, string])[] = [
      [
        "GLOSSARY.md",
        "Ada ada Al GitHub\n",
        "Al Ada <ada@example.invalid>",
        "one",
      ],
      [
        "README.md",
        "GitHub dependabot\n",
        "dependabot[bot] <bot@example.invalid>",
        "two",
      ],
      ["AGENTS.md", "GitHub\n", "GitHub <noreply@example.invalid>", "three"],
    ];
    try {
      for (const [file, content, author, message] of commits) {
        writeFileSync(join(root, file), content);
        git(root, "add", "--", file);
        git(root, "commit", "--quiet", `--author=${author}`, "-m", message);
      }

      const words = commitAuthorWords(root);
      expect(words).toEqual(["Ada"]);
      expect(scanShippedContent(root, words).findings).toEqual([
        { file: "GLOSSARY.md", line: 1, kind: "author-name", match: "Ada" },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  testTimeoutForCommands(8, gitTimeoutMilliseconds),
);

test("scans examples/ when present and respects allow-list entries", () => {
  expect(shippedContentPaths).toContain("examples");

  withShippedFixture(
    {
      "examples/sample.md": "Credit: Ada\nOther: person@personal-domain.org\n",
    },
    (root) => {
      const result = scanShippedContent(
        root,
        ["Ada"],
        [
          {
            file: "examples/sample.md",
            match: "Ada",
            reason: "reviewed credit line",
          },
        ],
      );
      expect(result.files).toEqual(["examples/sample.md"]);
      expect(result.findings).toEqual([
        {
          file: "examples/sample.md",
          line: 2,
          kind: "email",
          match: "person@personal-domain.org",
        },
      ]);
    },
  );
});

test("the leak check refuses a planted email in .changeset/ and a planted home path in .github/", () => {
  const homePath = ["", "Users", "someone", "notes"].join("/");
  withShippedFixture(
    {
      ".changeset/planted.md": "---\n---\n\nAsk person@personal-domain.org.\n",
      ".github/workflows/planted.yml": `steps:\n  - run: cat ${homePath}\n`,
    },
    (root) => {
      const result = scanShippedContent(root, []);
      expect(result.findings).toEqual([
        {
          file: ".changeset/planted.md",
          line: 4,
          kind: "email",
          match: "person@personal-domain.org",
        },
        {
          file: ".github/workflows/planted.yml",
          line: 2,
          kind: "home-path",
          match: ["", "Users", "someone"].join("/"),
        },
      ]);
    },
  );
});

test("refuses leaks next to Markdown and punctuation delimiters across all detectors and accepts non-leaks", () => {
  type DelimiterCase = readonly [
    line: string,
    expected: readonly (readonly [ShippedContentFinding["kind"], string])[],
  ];

  const cases: readonly DelimiterCase[] = [
    ["<~/notes>", [["home-path", "~/notes"]]],
    ["[~/notes]", [["home-path", "~/notes"]]],
    ["dir:~/notes", [["home-path", "~/notes"]]],
    ["**~/notes**", [["home-path", "~/notes"]]],
    ["PATH=/usr/bin:~/bin", [["home-path", "~/bin"]]],
    ["_~/notes_", [["home-path", "~/notes"]]],
    ["__~/notes__", [["home-path", "~/notes"]]],
    ["~~~/notes~~", [["home-path", "~/notes"]]],
    ["\\~/notes", [["home-path", "~/notes"]]],
    ["_someone@gmail.com_", [["email", "someone@gmail.com"]]],
    ["__someone@gmail.com__", [["email", "someone@gmail.com"]]],
    ["someone@gmail.com_extra", [["email", "someone@gmail.com"]]],
    ["_Ada_", [["author-name", "Ada"]]],
    ["__Ada__", [["author-name", "Ada"]]],
    [
      "Ada_Lovelace",
      [
        ["author-name", "Ada"],
        ["author-name", "Lovelace"],
      ],
    ],
    ["foo/~/bar", []],
    ["https://example.com/~/foo", []],
    ["a@example.com", []],
    ["Adapter", []],
    ["GitHub", []],
  ];

  const expectedFindings: ShippedContentFinding[] = [];
  for (const [index, [, expected]] of cases.entries()) {
    for (const [kind, match] of expected) {
      expectedFindings.push({
        file: "GLOSSARY.md",
        line: index + 1,
        kind,
        match,
      });
    }
  }

  withShippedFixture(
    {
      "GLOSSARY.md": cases.map(([line]) => line).join("\n"),
    },
    (root) => {
      const result = scanShippedContent(root, ["Ada", "Lovelace"]);
      expect(result.findings).toEqual(expectedFindings);
    },
  );
});
