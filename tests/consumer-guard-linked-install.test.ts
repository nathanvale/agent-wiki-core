import { expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  type InstallFinding,
  installFindings,
} from "../src/consumer-guard/index.ts";
import {
  WikiReadRefusal,
  readInstalledPackageTextOptional,
} from "../src/shared/wiki-read.ts";
import { testFolder } from "./support/test-folder.ts";

const pinnedCommit = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const coreStoreName = `agent-wiki-core@github+example-agent-wiki-core-${pinnedCommit.slice(0, 7)}`;
const kernelStoreA = "agent-cli-kernel@github+example-agent-cli-kernel-1111111";
const kernelStoreB = "agent-cli-kernel@github+example-agent-cli-kernel-2222222";
const shippedPointerBody = [
  "---",
  "name: wiki",
  "description: Pointer to the wiki skill.",
  "---",
  "",
  "Read node_modules/agent-wiki-core/skills/wiki/SKILL.md.",
  "",
].join("\n");

function writeFixtureFile(root: string, path: string, content: string): void {
  const fullPath = join(root, path);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
}

function defaultPackageJson(): string {
  return JSON.stringify(
    {
      name: "example-wiki",
      private: true,
      dependencies: {
        "agent-wiki-core": `github:example/agent-wiki-core#${pinnedCommit}`,
      },
    },
    null,
    2,
  );
}

function defaultBunLock(): string {
  const shortCommit = pinnedCommit.slice(0, 7);
  return JSON.stringify(
    {
      lockfileVersion: 3,
      workspaces: {
        "": {
          dependencies: {
            "agent-wiki-core": `github:example/agent-wiki-core#${pinnedCommit}`,
          },
        },
      },
      packages: {
        "agent-wiki-core": [
          `agent-wiki-core@github:example/agent-wiki-core#${shortCommit}`,
          {},
          `example-agent-wiki-core-${shortCommit}`,
          "sha512-example",
        ],
      },
    },
    null,
    2,
  );
}

type IsolatedWikiOptions = {
  readonly siblingKernelMode?:
    | "matching"
    | "diverged"
    | "missing"
    | "outside-node-modules"
    | "dangling";
  readonly includeTopLevelKernel?: boolean;
  readonly hoistedNestedKernel?: boolean;
};

type IsolatedWikiFixture = {
  readonly wikiRoot: string;
  readonly realCoreFolder: string;
  readonly outsideFolder: string;
};

function createRelativeSymlink(targetPath: string, linkPath: string): void {
  mkdirSync(dirname(linkPath), { recursive: true });
  symlinkSync(relative(dirname(linkPath), targetPath), linkPath);
}

function withIsolatedConsumerWiki(
  options: IsolatedWikiOptions,
  check: (fixture: IsolatedWikiFixture) => void,
): void {
  const wikiRoot = testFolder("consumer-guard-isolated-");
  const outsideFolder = testFolder("consumer-guard-outside-");
  const siblingMode = options.siblingKernelMode ?? "matching";
  const includeTopLevelKernel = options.includeTopLevelKernel ?? true;
  try {
    writeFixtureFile(wikiRoot, "package.json", defaultPackageJson());
    writeFixtureFile(wikiRoot, "bun.lock", defaultBunLock());
    writeFixtureFile(
      wikiRoot,
      ".agents/skills/wiki/SKILL.md",
      shippedPointerBody,
    );

    const coreStorePrefix = `node_modules/.bun/${coreStoreName}/node_modules/agent-wiki-core`;
    writeFixtureFile(
      wikiRoot,
      `${coreStorePrefix}/.bun-tag`,
      `example-agent-wiki-core-${pinnedCommit.slice(0, 7)}\n`,
    );
    writeFixtureFile(
      wikiRoot,
      `${coreStorePrefix}/skills/wiki/SKILL.md`,
      "# Wiki skill\n",
    );
    writeFixtureFile(
      wikiRoot,
      `${coreStorePrefix}/skills/wiki/pointer/SKILL.md`,
      shippedPointerBody,
    );
    if (options.hoistedNestedKernel === true) {
      writeFixtureFile(
        wikiRoot,
        `${coreStorePrefix}/node_modules/agent-cli-kernel/package.json`,
        JSON.stringify({ name: "agent-cli-kernel" }),
      );
    }

    const kernelAPrefix = `node_modules/.bun/${kernelStoreA}/node_modules/agent-cli-kernel`;
    writeFixtureFile(
      wikiRoot,
      `${kernelAPrefix}/package.json`,
      JSON.stringify({ name: "agent-cli-kernel" }),
    );

    const realCoreFolder = join(wikiRoot, coreStorePrefix);
    const realKernelA = join(wikiRoot, kernelAPrefix);
    createRelativeSymlink(
      realCoreFolder,
      join(wikiRoot, "node_modules/agent-wiki-core"),
    );
    if (includeTopLevelKernel) {
      createRelativeSymlink(
        realKernelA,
        join(wikiRoot, "node_modules/agent-cli-kernel"),
      );
    }

    const siblingKernelLink = join(
      wikiRoot,
      `node_modules/.bun/${coreStoreName}/node_modules/agent-cli-kernel`,
    );
    if (siblingMode === "matching") {
      createRelativeSymlink(realKernelA, siblingKernelLink);
    } else if (siblingMode === "diverged") {
      const kernelBPrefix = `node_modules/.bun/${kernelStoreB}/node_modules/agent-cli-kernel`;
      writeFixtureFile(
        wikiRoot,
        `${kernelBPrefix}/package.json`,
        JSON.stringify({ name: "agent-cli-kernel" }),
      );
      createRelativeSymlink(join(wikiRoot, kernelBPrefix), siblingKernelLink);
    } else if (siblingMode === "outside-node-modules") {
      const escapedKernel = join(outsideFolder, "agent-cli-kernel");
      writeFixtureFile(
        escapedKernel,
        "package.json",
        JSON.stringify({ name: "agent-cli-kernel" }),
      );
      symlinkSync(escapedKernel, siblingKernelLink);
    } else if (siblingMode === "dangling") {
      symlinkSync(
        join(wikiRoot, "node_modules/.bun/missing-kernel"),
        siblingKernelLink,
      );
    }

    check({ wikiRoot, realCoreFolder, outsideFolder });
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
    rmSync(outsideFolder, { recursive: true, force: true });
  }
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

function expectSingleNestedKernelFinding(
  findings: readonly InstallFinding[],
): InstallFinding {
  expect(findings).toHaveLength(1);
  const [finding] = findings;
  if (finding === undefined) {
    throw new Error("Expected one nested-kernel finding, got none.");
  }
  expect(finding.kind).toBe("nested-kernel");
  expect(finding.detail.length).toBeGreaterThan(0);
  expect(finding.repair.length).toBeGreaterThan(0);
  return finding;
}

test("isolated linker layout with matching kernel pins returns no install findings", () => {
  withIsolatedConsumerWiki({}, ({ wikiRoot }) => {
    expect(installFindings(wikiRoot)).toEqual([]);
  });
});

test("isolated linker layout with diverged sibling kernel returns a nested-kernel finding", () => {
  withIsolatedConsumerWiki(
    { siblingKernelMode: "diverged" },
    ({ wikiRoot }) => {
      const finding = expectSingleNestedKernelFinding(
        installFindings(wikiRoot),
      );
      expect(finding.repair).toContain("agent-cli-kernel");
    },
  );
});

test("isolated linker layout with hoisted nested kernel inside resolved core returns a nested-kernel finding", () => {
  withIsolatedConsumerWiki({ hoistedNestedKernel: true }, ({ wikiRoot }) => {
    const finding = expectSingleNestedKernelFinding(installFindings(wikiRoot));
    expect(finding.path).toBe(
      "node_modules/agent-wiki-core/node_modules/agent-cli-kernel",
    );
  });
});

test("isolated linker layout with missing top-level kernel when sibling exists returns a nested-kernel finding", () => {
  withIsolatedConsumerWiki(
    { includeTopLevelKernel: false, siblingKernelMode: "matching" },
    ({ wikiRoot }) => {
      const finding = expectSingleNestedKernelFinding(
        installFindings(wikiRoot),
      );
      expect(finding.repair).toContain("agent-cli-kernel");
    },
  );
});

test("isolated linker layout with no sibling kernel and no nested kernel returns no findings", () => {
  withIsolatedConsumerWiki({ siblingKernelMode: "missing" }, ({ wikiRoot }) => {
    expect(installFindings(wikiRoot)).toEqual([]);
  });
});

test("isolated linker layout with sibling kernel escaping node_modules or dangling returns a nested-kernel finding", () => {
  withIsolatedConsumerWiki(
    { siblingKernelMode: "outside-node-modules" },
    ({ wikiRoot }) => {
      const finding = expectSingleNestedKernelFinding(
        installFindings(wikiRoot),
      );
      expect(finding.repair).toContain("bun install");
    },
  );

  withIsolatedConsumerWiki(
    { siblingKernelMode: "dangling" },
    ({ wikiRoot }) => {
      const finding = expectSingleNestedKernelFinding(
        installFindings(wikiRoot),
      );
      expect(finding.repair).toContain("bun install");
    },
  );
});

test("readInstalledPackageTextOptional reads scoped isolated package and refuses symlinked scope folder", () => {
  const wikiRoot = testFolder("read-installed-scoped-");
  try {
    const targetPrefix =
      "node_modules/.bun/@scope+pkg@1.0.0/node_modules/@scope/pkg";
    writeFixtureFile(wikiRoot, `${targetPrefix}/hello.txt`, "scoped ok\n");
    createRelativeSymlink(
      join(wikiRoot, targetPrefix),
      join(wikiRoot, "node_modules/@scope/pkg"),
    );

    expect(
      readInstalledPackageTextOptional(
        wikiRoot,
        "node_modules/@scope/pkg/hello.txt",
      ),
    ).toBe("scoped ok\n");

    const altScope = join(wikiRoot, "node_modules/.bun/alt-scope");
    writeFixtureFile(altScope, "pkg/hello.txt", "linked scope\n");
    rmSync(join(wikiRoot, "node_modules/@scope"), {
      recursive: true,
      force: true,
    });
    symlinkSync(altScope, join(wikiRoot, "node_modules/@scope"));

    const refusal = captureWikiReadRefusal(() => {
      readInstalledPackageTextOptional(
        wikiRoot,
        "node_modules/@scope/pkg/hello.txt",
      );
    });
    expect(refusal.reason).toBe("linked-folder");
    expect(refusal.message).toContain("Repair:");
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
  }
});

test("readInstalledPackageTextOptional refuses package symlinks escaping node_modules including lookalike prefix", () => {
  const wikiRoot = testFolder("read-installed-escape-");
  const outsideRoot = testFolder("read-installed-outside-");
  try {
    writeFixtureFile(wikiRoot, "outside-nm/core/file.txt", "sibling escape\n");
    writeFixtureFile(
      wikiRoot,
      "node_modules-evil/core/file.txt",
      "prefix escape\n",
    );
    writeFixtureFile(outsideRoot, "core/file.txt", "outside wiki\n");
    mkdirSync(join(wikiRoot, "node_modules"), { recursive: true });

    const escapeTargets = [
      join(wikiRoot, "outside-nm/core"),
      join(wikiRoot, "node_modules-evil/core"),
      join(outsideRoot, "core"),
      join(wikiRoot, "node_modules"),
    ];

    for (const target of escapeTargets) {
      const pkgLink = join(wikiRoot, "node_modules/agent-wiki-core");
      rmSync(pkgLink, { recursive: true, force: true });
      symlinkSync(target, pkgLink);
      const refusal = captureWikiReadRefusal(() => {
        readInstalledPackageTextOptional(
          wikiRoot,
          "node_modules/agent-wiki-core/file.txt",
        );
      });
      expect(refusal.reason).toBe("linked-folder");
      expect(refusal.message).toContain("Repair:");
    }
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
    rmSync(outsideRoot, { recursive: true, force: true });
  }
});

test("readInstalledPackageTextOptional refuses dangling package symlink, symlinked node_modules, and non-package symlinks", () => {
  const wikiRoot = testFolder("read-installed-dangling-");
  try {
    mkdirSync(join(wikiRoot, "node_modules"), { recursive: true });
    symlinkSync(
      join(wikiRoot, "node_modules/.bun/does-not-exist"),
      join(wikiRoot, "node_modules/agent-wiki-core"),
    );
    const danglingRefusal = captureWikiReadRefusal(() => {
      readInstalledPackageTextOptional(
        wikiRoot,
        "node_modules/agent-wiki-core/.bun-tag",
      );
    });
    expect(danglingRefusal.reason).toBe("linked-folder");

    writeFixtureFile(wikiRoot, "real-folder/file.txt", "inside\n");
    symlinkSync(join(wikiRoot, "real-folder"), join(wikiRoot, "linked-folder"));
    const nonPackageRefusal = captureWikiReadRefusal(() => {
      readInstalledPackageTextOptional(wikiRoot, "linked-folder/file.txt");
    });
    expect(nonPackageRefusal.reason).toBe("linked-folder");

    rmSync(join(wikiRoot, "node_modules"), { recursive: true, force: true });
    symlinkSync(join(wikiRoot, "real-folder"), join(wikiRoot, "node_modules"));
    const nmRefusal = captureWikiReadRefusal(() => {
      readInstalledPackageTextOptional(
        wikiRoot,
        "node_modules/agent-wiki-core/.bun-tag",
      );
    });
    expect(nmRefusal.reason).toBe("linked-folder");
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
  }
});

test("readInstalledPackageTextOptional refuses symlinked interior folder and symlinked leaf file inside isolated package", () => {
  withIsolatedConsumerWiki({}, ({ wikiRoot, realCoreFolder }) => {
    const insideTargetFolder = join(wikiRoot, "node_modules/.bun/extra-skills");
    writeFixtureFile(insideTargetFolder, "wiki/SKILL.md", "# Linked skills\n");
    rmSync(join(realCoreFolder, "skills"), { recursive: true, force: true });
    symlinkSync(insideTargetFolder, join(realCoreFolder, "skills"));

    const interiorRefusal = captureWikiReadRefusal(() => {
      readInstalledPackageTextOptional(
        wikiRoot,
        "node_modules/agent-wiki-core/skills/wiki/SKILL.md",
      );
    });
    expect(interiorRefusal.reason).toBe("linked-folder");

    const insideTargetFile = join(wikiRoot, "node_modules/.bun/real-tag");
    writeFileSync(
      insideTargetFile,
      `example-agent-wiki-core-${pinnedCommit.slice(0, 7)}\n`,
    );
    rmSync(join(realCoreFolder, ".bun-tag"));
    symlinkSync(insideTargetFile, join(realCoreFolder, ".bun-tag"));

    const leafRefusal = captureWikiReadRefusal(() => {
      readInstalledPackageTextOptional(
        wikiRoot,
        "node_modules/agent-wiki-core/.bun-tag",
      );
    });
    expect(leafRefusal.reason).toBe("symbolic-link");

    const skillTargetFile = join(wikiRoot, "node_modules/.bun/real-skill.md");
    writeFileSync(skillTargetFile, "# Linked leaf skill\n");
    const realSkillsFolder = join(wikiRoot, "node_modules/.bun/real-skills");
    writeFixtureFile(realSkillsFolder, "wiki/SKILL.md", "# Skill\n");
    rmSync(join(realCoreFolder, "skills"), { recursive: true, force: true });
    mkdirSync(join(realCoreFolder, "skills/wiki"), { recursive: true });
    symlinkSync(skillTargetFile, join(realCoreFolder, "skills/wiki/SKILL.md"));

    const skillLeafRefusal = captureWikiReadRefusal(() => {
      readInstalledPackageTextOptional(
        wikiRoot,
        "node_modules/agent-wiki-core/skills/wiki/SKILL.md",
      );
    });
    expect(skillLeafRefusal.reason).toBe("symbolic-link");
  });
});

test("readInstalledPackageTextOptional refuses package symlink to regular file and installFindings refuses symlinked node_modules", () => {
  withIsolatedConsumerWiki({}, ({ wikiRoot, outsideFolder }) => {
    const insideFile = join(wikiRoot, "node_modules/.bun/not-a-folder.txt");
    writeFileSync(insideFile, "file\n");
    rmSync(join(wikiRoot, "node_modules/agent-wiki-core"));
    symlinkSync(insideFile, join(wikiRoot, "node_modules/agent-wiki-core"));

    const fileRefusal = captureWikiReadRefusal(() => {
      readInstalledPackageTextOptional(
        wikiRoot,
        "node_modules/agent-wiki-core/.bun-tag",
      );
    });
    expect(fileRefusal.reason).toBe("not-regular");

    const altNodeModules = join(outsideFolder, "alt-node-modules");
    mkdirSync(altNodeModules, { recursive: true });
    rmSync(join(wikiRoot, "node_modules"), { recursive: true, force: true });
    symlinkSync(altNodeModules, join(wikiRoot, "node_modules"));

    const guardRefusal = captureWikiReadRefusal(() => {
      installFindings(wikiRoot);
    });
    expect(guardRefusal.reason).toBe("linked-folder");
    expect(guardRefusal.message).toContain("Repair:");
  });
});

test("isolated linker layout with top-level kernel escaping node_modules returns a nested-kernel finding", () => {
  withIsolatedConsumerWiki({}, ({ wikiRoot, outsideFolder }) => {
    const escapedKernel = join(outsideFolder, "escaped-top-kernel");
    writeFixtureFile(
      escapedKernel,
      "package.json",
      JSON.stringify({ name: "agent-cli-kernel" }),
    );
    rmSync(join(wikiRoot, "node_modules/agent-cli-kernel"));
    symlinkSync(escapedKernel, join(wikiRoot, "node_modules/agent-cli-kernel"));

    const finding = expectSingleNestedKernelFinding(installFindings(wikiRoot));
    expect(finding.path).toBe("node_modules/agent-cli-kernel");
    expect(finding.repair).toContain("bun install");
  });
});
