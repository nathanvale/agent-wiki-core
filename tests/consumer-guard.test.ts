import { expect, test } from "bun:test";
import {
  linkSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  type InstallFinding,
  installFindings,
} from "../src/consumer-guard/index.ts";
import { WikiReadRefusal } from "../src/shared/wiki-read.ts";
import { testFolder } from "./support/test-folder.ts";

const pinnedCommit = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const otherCommit = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const shippedPointerBody = [
  "---",
  "name: wiki",
  "description: Pointer to the wiki skill.",
  "---",
  "",
  "Read node_modules/agent-wiki-core/skills/wiki/SKILL.md.",
  "",
].join("\n");

type ConsumerWikiOptions = {
  readonly packageJson?: string;
  readonly bunLock?: string | null;
  readonly bunTag?: string | null;
  readonly wikiSkill?: string | null;
  readonly shippedPointer?: string | null;
  readonly installedPointer?: string | null;
  readonly nestedKernel?: boolean;
};

function writeFixtureFile(root: string, path: string, content: string): void {
  const fullPath = join(root, path);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
}

function defaultPackageJson(commit = pinnedCommit): string {
  return JSON.stringify(
    {
      name: "example-wiki",
      private: true,
      dependencies: {
        "agent-wiki-core": `github:example/agent-wiki-core#${commit}`,
      },
    },
    null,
    2,
  );
}

function defaultBunLock(
  declaredCommit = pinnedCommit,
  resolvedCommit = pinnedCommit.slice(0, 7),
): string {
  return JSON.stringify(
    {
      lockfileVersion: 3,
      workspaces: {
        "": {
          dependencies: {
            "agent-wiki-core": `github:example/agent-wiki-core#${declaredCommit}`,
          },
        },
      },
      packages: {
        "agent-wiki-core": [
          `agent-wiki-core@github:example/agent-wiki-core#${resolvedCommit}`,
          {},
          `example-agent-wiki-core-${resolvedCommit}`,
          "sha512-example",
        ],
      },
    },
    null,
    2,
  );
}

function withConsumerWiki(
  options: ConsumerWikiOptions,
  check: (wikiRoot: string) => void,
): void {
  const wikiRoot = testFolder("consumer-guard-");
  try {
    writeFixtureFile(
      wikiRoot,
      "package.json",
      options.packageJson ?? defaultPackageJson(),
    );
    if (options.bunLock !== null)
      writeFixtureFile(
        wikiRoot,
        "bun.lock",
        options.bunLock ?? defaultBunLock(),
      );
    if (options.bunTag !== null)
      writeFixtureFile(
        wikiRoot,
        "node_modules/agent-wiki-core/.bun-tag",
        options.bunTag ??
          `example-agent-wiki-core-${pinnedCommit.slice(0, 7)}\n`,
      );
    if (options.wikiSkill !== null)
      writeFixtureFile(
        wikiRoot,
        "node_modules/agent-wiki-core/skills/wiki/SKILL.md",
        options.wikiSkill ?? "# Wiki skill\n",
      );
    if (options.shippedPointer !== null)
      writeFixtureFile(
        wikiRoot,
        "node_modules/agent-wiki-core/skills/wiki/pointer/SKILL.md",
        options.shippedPointer ?? shippedPointerBody,
      );
    if (options.installedPointer !== null)
      writeFixtureFile(
        wikiRoot,
        ".agents/skills/wiki/SKILL.md",
        options.installedPointer ?? shippedPointerBody,
      );
    if (options.nestedKernel === true)
      writeFixtureFile(
        wikiRoot,
        "node_modules/agent-wiki-core/node_modules/agent-cli-kernel/package.json",
        JSON.stringify({ name: "agent-cli-kernel" }),
      );
    check(wikiRoot);
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
  }
}

function expectSingleFinding(
  findings: readonly InstallFinding[],
  kind: InstallFinding["kind"],
  path: string,
): InstallFinding {
  expect(findings).toHaveLength(1);
  const [finding] = findings;
  if (finding === undefined)
    throw new Error(`Expected one ${kind} finding, got none.`);
  expect(finding.kind).toBe(kind);
  expect(finding.path).toBe(path);
  expect(finding.detail.length).toBeGreaterThan(0);
  expect(finding.repair.length).toBeGreaterThan(0);
  return finding;
}

test("clean consumer wiki install returns no install findings", () => {
  withConsumerWiki({}, (wikiRoot) => {
    expect(installFindings(wikiRoot)).toEqual([]);
  });
});

test("hand-edited installed pointer returns an install finding with repair", () => {
  withConsumerWiki(
    { installedPointer: `${shippedPointerBody}\nHand edit.\n` },
    (wikiRoot) => {
      const finding = expectSingleFinding(
        installFindings(wikiRoot),
        "installed-pointer-differs",
        ".agents/skills/wiki/SKILL.md",
      );
      expect(finding.repair).toContain(".agents/skills/wiki/SKILL.md");
    },
  );
});

test("missing installed pointer returns an install finding with repair", () => {
  withConsumerWiki({ installedPointer: null }, (wikiRoot) => {
    const finding = expectSingleFinding(
      installFindings(wikiRoot),
      "installed-pointer-missing",
      ".agents/skills/wiki/SKILL.md",
    );
    expect(finding.repair).toContain(".agents/skills/wiki/SKILL.md");
  });
});

test("missing full wiki skill returns an install finding with repair", () => {
  withConsumerWiki({ wikiSkill: null }, (wikiRoot) => {
    const finding = expectSingleFinding(
      installFindings(wikiRoot),
      "wiki-skill-missing",
      "node_modules/agent-wiki-core/skills/wiki/SKILL.md",
    );
    expect(finding.repair).toContain("bun install --frozen-lockfile");
  });
});

test("missing shipped pointer returns an install finding with repair", () => {
  withConsumerWiki({ shippedPointer: null }, (wikiRoot) => {
    const finding = expectSingleFinding(
      installFindings(wikiRoot),
      "shipped-pointer-missing",
      "node_modules/agent-wiki-core/skills/wiki/pointer/SKILL.md",
    );
    expect(finding.repair).toContain("bun install --frozen-lockfile");
  });
});

test("core pin that disagrees with bun.lock declared commit returns an install finding", () => {
  withConsumerWiki(
    { bunLock: defaultBunLock(otherCommit, otherCommit.slice(0, 7)) },
    (wikiRoot) => {
      const finding = expectSingleFinding(
        installFindings(wikiRoot),
        "lockfile-disagrees",
        "bun.lock",
      );
      expect(finding.repair).toContain("bun install");
    },
  );
});

test("core pin that disagrees with bun.lock resolved commit returns an install finding", () => {
  withConsumerWiki(
    { bunLock: defaultBunLock(pinnedCommit, otherCommit.slice(0, 7)) },
    (wikiRoot) => {
      const finding = expectSingleFinding(
        installFindings(wikiRoot),
        "lockfile-disagrees",
        "bun.lock",
      );
      expect(finding.repair).toContain("bun update agent-wiki-core");
    },
  );
});

test("missing bun.lock returns an install finding with repair", () => {
  withConsumerWiki({ bunLock: null }, (wikiRoot) => {
    const finding = expectSingleFinding(
      installFindings(wikiRoot),
      "lockfile-disagrees",
      "bun.lock",
    );
    expect(finding.repair).toContain("bun install");
  });
});

test("installed package that disagrees with the core pin returns an install finding", () => {
  withConsumerWiki(
    { bunTag: `example-agent-wiki-core-${otherCommit.slice(0, 7)}\n` },
    (wikiRoot) => {
      const finding = expectSingleFinding(
        installFindings(wikiRoot),
        "installed-core-disagrees",
        "node_modules/agent-wiki-core",
      );
      expect(finding.repair).toContain("bun install --frozen-lockfile");
    },
  );
});

test("missing core pin in package.json returns an install finding with repair", () => {
  withConsumerWiki(
    { packageJson: JSON.stringify({ name: "example-wiki", dependencies: {} }) },
    (wikiRoot) => {
      const finding = expectSingleFinding(
        installFindings(wikiRoot),
        "core-pin-missing",
        "package.json",
      );
      expect(finding.repair).toContain("package.json");
    },
  );
});

test("nested kernel under installed wiki core returns a nested-kernel install finding", () => {
  withConsumerWiki({ nestedKernel: true }, (wikiRoot) => {
    const finding = expectSingleFinding(
      installFindings(wikiRoot),
      "nested-kernel",
      "node_modules/agent-wiki-core/node_modules/agent-cli-kernel",
    );
    expect(finding.repair).toContain("agent-cli-kernel");
  });
});

test("consumer-guard subpath export exposes installFindings", async () => {
  const exported = await import("agent-wiki-core/consumer-guard");
  expect(exported.installFindings).toBe(installFindings);
});

test("consumer guard refuses planted symbolic links at folder and file paths with cause and repair", () => {
  withConsumerWiki({}, (wikiRoot) => {
    const outside = testFolder("wcore-207b-guard-");
    try {
      writeFixtureFile(outside, "skills/wiki/SKILL.md", shippedPointerBody);
      rmSync(join(wikiRoot, ".agents"), { recursive: true, force: true });
      symlinkSync(outside, join(wikiRoot, ".agents"));
      expect(() => installFindings(wikiRoot)).toThrow("Repair:");

      rmSync(join(wikiRoot, ".agents"));
      writeFixtureFile(
        wikiRoot,
        ".agents/skills/wiki/SKILL.md",
        shippedPointerBody,
      );
      const outsidePackage = join(outside, "package.json");
      writeFileSync(outsidePackage, defaultPackageJson());
      rmSync(join(wikiRoot, "package.json"));
      symlinkSync(outsidePackage, join(wikiRoot, "package.json"));
      expect(() => installFindings(wikiRoot)).toThrow("Repair:");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

test("nested-kernel check returns a finding with cause and repair when nested node_modules is a symbolic link", () => {
  withConsumerWiki({}, (wikiRoot) => {
    const outside = testFolder("wcore-207g-guard-");
    try {
      symlinkSync(
        outside,
        join(wikiRoot, "node_modules", "agent-wiki-core", "node_modules"),
      );
      const finding = expectSingleFinding(
        installFindings(wikiRoot),
        "nested-kernel",
        "node_modules/agent-wiki-core/node_modules/agent-cli-kernel",
      );
      expect(finding.repair).toContain("Repair:");
      expect(finding.repair).toContain("bun install");
      expect(finding.repair.toLowerCase()).not.toContain("replace");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

const installedPackageFiles = [
  "node_modules/agent-wiki-core/.bun-tag",
  "node_modules/agent-wiki-core/skills/wiki/SKILL.md",
  "node_modules/agent-wiki-core/skills/wiki/pointer/SKILL.md",
] as const;

const consumerRepositoryFiles = [
  "package.json",
  "bun.lock",
  ".agents/skills/wiki/SKILL.md",
] as const;

const installedPackageSymlinkTargets = [
  { path: "node_modules", isFolder: true },
  { path: "node_modules/agent-wiki-core", isFolder: true },
  { path: "node_modules/agent-wiki-core/.bun-tag", isFolder: false },
  { path: "node_modules/agent-wiki-core/skills", isFolder: true },
  { path: "node_modules/agent-wiki-core/skills/wiki", isFolder: true },
  {
    path: "node_modules/agent-wiki-core/skills/wiki/SKILL.md",
    isFolder: false,
  },
  {
    path: "node_modules/agent-wiki-core/skills/wiki/pointer",
    isFolder: true,
  },
  {
    path: "node_modules/agent-wiki-core/skills/wiki/pointer/SKILL.md",
    isFolder: false,
  },
] as const;

function hardLinkFromSiblingCache(
  wikiRoot: string,
  cacheRoot: string,
  relativePath: string,
): void {
  const targetPath = join(wikiRoot, relativePath);
  const cachePath = join(cacheRoot, relativePath);
  mkdirSync(dirname(cachePath), { recursive: true });
  linkSync(targetPath, cachePath);
}

function captureWikiReadRefusal(run: () => void): WikiReadRefusal {
  try {
    run();
  } catch (error) {
    if (error instanceof WikiReadRefusal) return error;
    throw error;
  }
  throw new Error("Expected WikiReadRefusal, but no error was thrown.");
}

test("consumer guard accepts hard-linked installed package files for every non-empty subset", () => {
  const totalMasks = 1 << installedPackageFiles.length;
  for (let mask = 1; mask < totalMasks; mask += 1) {
    withConsumerWiki({}, (wikiRoot) => {
      const cacheRoot = testFolder("wcore-cguard-hl-cache-");
      try {
        for (let index = 0; index < installedPackageFiles.length; index += 1) {
          if ((mask & (1 << index)) === 0) continue;
          const relativePath = installedPackageFiles[index];
          if (relativePath === undefined) continue;
          hardLinkFromSiblingCache(wikiRoot, cacheRoot, relativePath);
        }
        expect(installFindings(wikiRoot)).toEqual([]);
      } finally {
        rmSync(cacheRoot, { recursive: true, force: true });
      }
    });
  }
});

test("consumer guard refuses hard-linked consumer repository files with hard-link reason and repair", () => {
  for (const relativePath of consumerRepositoryFiles) {
    withConsumerWiki({}, (wikiRoot) => {
      const outsideRoot = testFolder("wcore-cguard-hl-consumer-");
      try {
        hardLinkFromSiblingCache(wikiRoot, outsideRoot, relativePath);
        const refusal = captureWikiReadRefusal(() => {
          installFindings(wikiRoot);
        });
        expect(refusal.reason).toBe("hard-link");
        expect(refusal.message).toContain("Repair:");
      } finally {
        rmSync(outsideRoot, { recursive: true, force: true });
      }
    });
  }
});

test("consumer guard refuses symbolic links at every folder and file level under installed wiki core", () => {
  for (const target of installedPackageSymlinkTargets) {
    withConsumerWiki({}, (wikiRoot) => {
      const outsideRoot = testFolder("wcore-cguard-hl-symlink-");
      try {
        const outsideTarget = join(outsideRoot, "target");
        if (target.isFolder) {
          mkdirSync(outsideTarget, { recursive: true });
        } else {
          writeFileSync(outsideTarget, "outside content\n");
        }
        const plantedPath = join(wikiRoot, target.path);
        rmSync(plantedPath, { recursive: true, force: true });
        symlinkSync(outsideTarget, plantedPath);
        const refusal = captureWikiReadRefusal(() => {
          installFindings(wikiRoot);
        });
        expect(refusal.message).toContain("Repair:");
        expect(["symbolic-link", "linked-folder"]).toContain(refusal.reason);
      } finally {
        rmSync(outsideRoot, { recursive: true, force: true });
      }
    });
  }
});

test("consumer guard refuses a directory or invalid UTF-8 at an installed package file path", () => {
  withConsumerWiki({}, (wikiRoot) => {
    const tagPath = join(wikiRoot, "node_modules/agent-wiki-core/.bun-tag");
    rmSync(tagPath);
    mkdirSync(tagPath);
    const dirRefusal = captureWikiReadRefusal(() => {
      installFindings(wikiRoot);
    });
    expect(dirRefusal.reason).toBe("not-regular");
    expect(dirRefusal.message).toContain("Repair:");

    rmSync(tagPath, { recursive: true, force: true });
    writeFileSync(tagPath, new Uint8Array([0xff, 0xfe]));
    const utf8Refusal = captureWikiReadRefusal(() => {
      installFindings(wikiRoot);
    });
    expect(utf8Refusal.reason).toBe("not-utf8");
    expect(utf8Refusal.message).toContain("Repair:");
  });
});

test("consumer guard reports core-pin-missing instead of crashing when package.json makes Bun.JSONC.parse throw SyntaxError or RangeError", () => {
  const deepNesting = `${"[".repeat(50_000)}${"]".repeat(50_000)}`;
  const malformedManifests = [
    ["syntax error", '{"dependencies": {', SyntaxError],
    ["deep nesting range error", deepNesting, RangeError],
  ] as const;
  for (const [label, content, expectedError] of malformedManifests) {
    expect(() => Bun.JSONC.parse(content), label).toThrow(expectedError);
    withConsumerWiki({}, (wikiRoot) => {
      writeFileSync(join(wikiRoot, "package.json"), content, "utf8");
      const findings = installFindings(wikiRoot);
      expect(
        findings.map((finding) => finding.kind),
        label,
      ).toEqual(["core-pin-missing"]);
      expect(findings[0]?.path).toBe("package.json");
    });
  }
});
