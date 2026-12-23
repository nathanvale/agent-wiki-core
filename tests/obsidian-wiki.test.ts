import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  expectedObsidianFilesOracle,
  expectedObsidianIgnoredFilesOracle,
  expectedResearchVariantsOracle,
  expectedSavedViewFilesOracle,
  expectedSavedViewNewNoteBaseFindingKindsOracle,
  expectedSavedViewNewNoteFindingsOracle,
} from "./support/example-oracles.ts";
import type { ExpectedFindingOracle } from "./support/example-oracles.ts";
import { exitCodeOf } from "./support/fixture-process.ts";
import { readFamilyCheckRun, runCoreCli } from "./support/family-wiki.ts";
import { gitTimeoutMilliseconds } from "./support/git-command.ts";
import { git } from "./support/git-fixture.ts";
import { runNoteCheck } from "./support/note-check.ts";
import { buildObsidianWiki } from "./support/obsidian-wiki.ts";
import { testFolder } from "./support/test-folder.ts";
import {
  commandTimeoutMilliseconds,
  root,
  runBunScript,
  testTimeoutForCommands,
} from "./support/wiki.ts";

const buildAndCheckWikiTimeout = testTimeoutForCommands(4);
const scriptBuildTimeoutMilliseconds = testTimeoutForCommands(
  1,
  2 * commandTimeoutMilliseconds + 3 * gitTimeoutMilliseconds,
);
const scriptAndCheckWikiTimeout = testTimeoutForCommands(
  1,
  scriptBuildTimeoutMilliseconds +
    2 * gitTimeoutMilliseconds +
    2 * commandTimeoutMilliseconds,
);

const expectedNotePathsOracle: readonly string[] = [
  "wiki/projects/closed-project.md",
  "wiki/projects/sample-project.md",
  "wiki/projects/seed-project.md",
  "wiki/research/r1.md",
  "wiki/research/r2.md",
  "wiki/research/r3.md",
  "wiki/research/r4.md",
  "wiki/research/replaced-research-earlier.md",
  "wiki/research/replaced-research-stale.md",
];

const capturedNewButtonNotePath = join(
  root,
  "tests/fixtures/obsidian-saved-view-new-note.md",
);

type VariantHeaderCase =
  | { readonly kind: "absent" }
  | { readonly kind: "present"; readonly variant: string };

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortFindings(
  findings: readonly ExpectedFindingOracle[],
): ExpectedFindingOracle[] {
  return [...findings].toSorted(
    (left, right) =>
      compareText(left.kind, right.kind) ||
      compareText(left.check, right.check),
  );
}

describe("obsidian fixture wiki", () => {
  test(
    "builds from examples and family example output and passes family check and note check with 0 findings",
    () => {
      const folder = testFolder("obsidian-wiki-build-");
      const built = buildObsidianWiki(folder);

      expect(built).toBe(folder);

      for (const fileName of expectedObsidianFilesOracle) {
        const builtPath = join(folder, ".obsidian", fileName);
        const sourcePath = join(root, "examples/obsidian", fileName);
        expect(existsSync(builtPath)).toBe(true);
        expect(readFileSync(builtPath, "utf8")).toBe(
          readFileSync(sourcePath, "utf8"),
        );
      }

      for (const fileName of expectedSavedViewFilesOracle) {
        const builtPath = join(folder, "saved-views", fileName);
        const sourcePath = join(root, "examples/saved-views", fileName);
        expect(existsSync(builtPath)).toBe(true);
        expect(readFileSync(builtPath, "utf8")).toBe(
          readFileSync(sourcePath, "utf8"),
        );
      }

      for (const notePath of expectedNotePathsOracle) {
        expect(existsSync(join(folder, notePath))).toBe(true);
      }

      expect(existsSync(join(folder, "src/README.txt"))).toBe(true);

      const gitignoreText = readFileSync(join(folder, ".gitignore"), "utf8");
      expect(gitignoreText).not.toContain("appearance.json");
      for (const ignoredFile of expectedObsidianIgnoredFilesOracle) {
        expect(gitignoreText).toContain(`.obsidian/${ignoredFile}`);
      }

      const projectText = readFileSync(
        join(folder, "wiki/projects/sample-project.md"),
        "utf8",
      );
      const aboutThisView = readFileSync(
        join(root, "examples/saved-views/research-about-this.base"),
        "utf8",
      ).trimEnd();
      expect(projectText).toContain(`\`\`\`base\n${aboutThisView}\n\`\`\``);
      expect(projectText).toContain("../research/r1.md");

      const familyCheck = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", folder]),
      );
      expect(familyCheck.exitCode, familyCheck.message).toBe(0);
      expect(familyCheck.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(familyCheck.notes).toBe(expectedNotePathsOracle.length);
      expect(familyCheck.findings).toEqual([]);

      const noteCheck = runNoteCheck(["--wiki", folder]);
      expect(noteCheck.exitCode, noteCheck.envelope.message).toBe(0);
      expect(noteCheck.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(noteCheck.envelope.result.data?.["findings"]).toEqual([]);
    },
    buildAndCheckWikiTimeout,
  );

  test(
    "script form builds the wiki, initializes a git repository with one commit, and passes checks",
    () => {
      const folder = testFolder("obsidian-wiki-cli-");
      const run = runBunScript(
        join(root, "tests/support/obsidian-wiki.ts"),
        [folder],
        { timeoutMilliseconds: scriptBuildTimeoutMilliseconds },
      );

      expect(run).toMatchObject({ kind: "exited" });

      expect(
        exitCodeOf(run, "obsidian wiki script"),
        `${run.stderr}${run.stdout}`,
      ).toBe(0);
      expect(git(folder, "rev-list", "--count", "HEAD")).toBe("1");
      expect(git(folder, "status", "--porcelain")).toBe("");
      expect(
        git(
          folder,
          "ls-files",
          ".obsidian/appearance.json",
          ".obsidian/snippets/hide-non-wiki-folders.css",
          "src/README.txt",
        ).split("\n"),
      ).toEqual([
        ".obsidian/appearance.json",
        ".obsidian/snippets/hide-non-wiki-folders.css",
        "src/README.txt",
      ]);

      const familyCheck = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", folder]),
      );
      expect(familyCheck.exitCode, familyCheck.message).toBe(0);
      expect(familyCheck.notes).toBe(expectedNotePathsOracle.length);
      expect(familyCheck.findings).toEqual([]);

      const noteCheck = runNoteCheck(["--wiki", folder]);
      expect(noteCheck.exitCode, noteCheck.envelope.message).toBe(0);
      expect(noteCheck.envelope.result.data?.["findings"]).toEqual([]);
    },
    scriptAndCheckWikiTimeout,
  );

  test(
    "family check reports the expected findings for the captured New button note",
    () => {
      const folder = testFolder("obsidian-wiki-new-button-");
      buildObsidianWiki(folder);

      const capturedBytes = readFileSync(capturedNewButtonNotePath);
      expect(capturedBytes.toString("utf8")).toBe(
        "---\nsummary:\ncreated:\n---\n",
      );
      writeFileSync(join(folder, "wiki/research/Untitled.md"), capturedBytes);

      const familyCheck = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", folder]),
      );
      expect(familyCheck.exitCode, familyCheck.message).toBe(0);
      expect(familyCheck.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(familyCheck.notes).toBe(expectedNotePathsOracle.length + 1);

      const untitledFindings = familyCheck.findings.filter(
        (finding) => finding.path === "wiki/research/Untitled.md",
      );
      expect(familyCheck.findings.length).toBe(untitledFindings.length);

      const observedFindings: readonly ExpectedFindingOracle[] = sortFindings(
        untitledFindings.map((finding) => ({
          kind: finding.kind,
          check: finding.check,
        })),
      );
      expect(observedFindings).toEqual(
        sortFindings(expectedSavedViewNewNoteFindingsOracle),
      );
    },
    buildAndCheckWikiTimeout,
  );

  test(
    "family check reports missing base fields for generated sparse headers across empty key orders and research variants",
    () => {
      const folder = testFolder("obsidian-wiki-sparse-header-class-");
      buildObsidianWiki(folder);

      const columnPools: readonly (readonly string[])[] = [
        ["summary", "created"],
        ["created", "summary", "replaced_by"],
        ["replaced_by", "created"],
      ];
      const variantCases: readonly VariantHeaderCase[] = [
        { kind: "absent" },
        ...expectedResearchVariantsOracle.map(
          (variant): VariantHeaderCase => ({ kind: "present", variant }),
        ),
      ];
      const generatedCases = columnPools.flatMap((emptyKeys, poolIndex) =>
        variantCases.map((variantCase, variantIndex) => ({
          fileName: `Sparse-${String(poolIndex)}-${String(variantIndex)}.md`,
          variantCase,
          emptyKeys,
        })),
      );

      for (const generated of generatedCases) {
        const lines = [
          "---",
          ...(generated.variantCase.kind === "absent"
            ? []
            : [`variant: ${generated.variantCase.variant}`]),
          ...generated.emptyKeys.map((key) => `${key}:`),
          "---",
          "",
        ];
        writeFileSync(
          join(folder, "wiki/research", generated.fileName),
          lines.join("\n"),
        );
      }

      const familyCheck = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", folder]),
      );
      expect(familyCheck.exitCode, familyCheck.message).toBe(0);
      expect(familyCheck.notes).toBe(
        expectedNotePathsOracle.length + generatedCases.length,
      );

      for (const generated of generatedCases) {
        const relativePath = `wiki/research/${generated.fileName}`;
        const observedKinds = new Set(
          familyCheck.findings
            .filter((finding) => finding.path === relativePath)
            .map((finding) => finding.kind),
        );
        for (const requiredKind of expectedSavedViewNewNoteBaseFindingKindsOracle) {
          expect(
            observedKinds.has(requiredKind),
            `${relativePath} -> ${requiredKind}`,
          ).toBe(true);
        }
        expect(
          observedKinds.has("variant-missing"),
          `${relativePath} variant-missing`,
        ).toBe(generated.variantCase.kind === "absent");
      }
    },
    buildAndCheckWikiTimeout,
  );
});
