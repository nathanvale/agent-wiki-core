import { expect, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installFindings } from "../src/consumer-guard/index.ts";
import { resolvePackageFolderEntry } from "../src/shared/installed-package.ts";
import { readInstalledPackageTextOptional } from "../src/shared/wiki-read.ts";
import {
  captureWikiReadRefusal,
  createRelativeSymlink,
  expectSingleNestedKernelFinding,
  pinnedCommit,
  withIsolatedConsumerWiki,
  writeFixtureFile,
} from "./support/consumer-guard-linked-install.ts";
import { testFolder } from "./support/test-folder.ts";

test("isolated linker layout with matching kernel pins returns no install findings", () => {
  withIsolatedConsumerWiki({
    check: ({ wikiRoot }) => {
      expect(installFindings(wikiRoot)).toEqual([]);
    },
  });
});

test("isolated linker layout with diverged sibling kernel returns a nested-kernel finding", () => {
  withIsolatedConsumerWiki({
    siblingKernelMode: "diverged",
    check: ({ wikiRoot }) => {
      const finding = expectSingleNestedKernelFinding({
        findings: installFindings(wikiRoot),
      });
      expect(finding.repair).toContain("agent-cli-kernel");
    },
  });
});

test("isolated linker layout with hoisted nested kernel inside resolved core returns a nested-kernel finding", () => {
  withIsolatedConsumerWiki({
    hoistedNestedKernel: true,
    check: ({ wikiRoot }) => {
      const finding = expectSingleNestedKernelFinding({
        findings: installFindings(wikiRoot),
      });
      expect(finding.path).toBe(
        "node_modules/agent-wiki-core/node_modules/agent-cli-kernel",
      );
    },
  });
});

test("isolated linker layout with missing top-level kernel when sibling exists returns a nested-kernel finding", () => {
  withIsolatedConsumerWiki({
    includeTopLevelKernel: false,
    siblingKernelMode: "matching",
    check: ({ wikiRoot }) => {
      const finding = expectSingleNestedKernelFinding({
        findings: installFindings(wikiRoot),
      });
      expect(finding.repair).toContain("agent-cli-kernel");
    },
  });
});

test("isolated linker layout with no sibling kernel and no nested kernel returns no findings", () => {
  withIsolatedConsumerWiki({
    siblingKernelMode: "missing",
    check: ({ wikiRoot }) => {
      expect(installFindings(wikiRoot)).toEqual([]);
    },
  });
});

test("isolated linker layout with sibling kernel escaping node_modules or dangling returns a nested-kernel finding", () => {
  withIsolatedConsumerWiki({
    siblingKernelMode: "outside-node-modules",
    check: ({ wikiRoot }) => {
      const finding = expectSingleNestedKernelFinding({
        findings: installFindings(wikiRoot),
      });
      expect(finding.repair).toContain("bun install");
    },
  });

  withIsolatedConsumerWiki({
    siblingKernelMode: "dangling",
    check: ({ wikiRoot }) => {
      const finding = expectSingleNestedKernelFinding({
        findings: installFindings(wikiRoot),
      });
      expect(finding.repair).toContain("bun install");
    },
  });
});

test("readInstalledPackageTextOptional reads scoped isolated package and refuses symlinked scope folder", () => {
  const wikiRoot = testFolder("read-installed-scoped-");
  try {
    const targetPrefix =
      "node_modules/.bun/@scope+pkg@1.0.0/node_modules/@scope/pkg";
    writeFixtureFile({
      root: wikiRoot,
      path: `${targetPrefix}/hello.txt`,
      content: "scoped ok\n",
    });
    createRelativeSymlink({
      targetPath: join(wikiRoot, targetPrefix),
      linkPath: join(wikiRoot, "node_modules/@scope/pkg"),
    });

    expect(
      readInstalledPackageTextOptional(
        wikiRoot,
        "node_modules/@scope/pkg/hello.txt",
      ),
    ).toBe("scoped ok\n");

    const altScope = join(wikiRoot, "node_modules/.bun/alt-scope");
    writeFixtureFile({
      root: altScope,
      path: "pkg/hello.txt",
      content: "linked scope\n",
    });
    rmSync(join(wikiRoot, "node_modules/@scope"), {
      recursive: true,
      force: true,
    });
    symlinkSync(altScope, join(wikiRoot, "node_modules/@scope"));

    const refusal = captureWikiReadRefusal({
      run: () => {
        readInstalledPackageTextOptional(
          wikiRoot,
          "node_modules/@scope/pkg/hello.txt",
        );
      },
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
    writeFixtureFile({
      root: wikiRoot,
      path: "outside-nm/core/file.txt",
      content: "sibling escape\n",
    });
    writeFixtureFile({
      root: wikiRoot,
      path: "node_modules-evil/core/file.txt",
      content: "prefix escape\n",
    });
    writeFixtureFile({
      root: outsideRoot,
      path: "core/file.txt",
      content: "outside wiki\n",
    });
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
      const refusal = captureWikiReadRefusal({
        run: () => {
          readInstalledPackageTextOptional(
            wikiRoot,
            "node_modules/agent-wiki-core/file.txt",
          );
        },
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
    const danglingRefusal = captureWikiReadRefusal({
      run: () => {
        readInstalledPackageTextOptional(
          wikiRoot,
          "node_modules/agent-wiki-core/.bun-tag",
        );
      },
    });
    expect(danglingRefusal.reason).toBe("linked-folder");

    writeFixtureFile({
      root: wikiRoot,
      path: "real-folder/file.txt",
      content: "inside\n",
    });
    symlinkSync(join(wikiRoot, "real-folder"), join(wikiRoot, "linked-folder"));
    const nonPackageRefusal = captureWikiReadRefusal({
      run: () => {
        readInstalledPackageTextOptional(wikiRoot, "linked-folder/file.txt");
      },
    });
    expect(nonPackageRefusal.reason).toBe("linked-folder");

    rmSync(join(wikiRoot, "node_modules"), { recursive: true, force: true });
    symlinkSync(join(wikiRoot, "real-folder"), join(wikiRoot, "node_modules"));
    const nmRefusal = captureWikiReadRefusal({
      run: () => {
        readInstalledPackageTextOptional(
          wikiRoot,
          "node_modules/agent-wiki-core/.bun-tag",
        );
      },
    });
    expect(nmRefusal.reason).toBe("linked-folder");
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
  }
});

test("readInstalledPackageTextOptional refuses symlinked interior folder and symlinked leaf file inside isolated package", () => {
  withIsolatedConsumerWiki({
    check: ({ wikiRoot, realCoreFolder }) => {
      const insideTargetFolder = join(
        wikiRoot,
        "node_modules/.bun/extra-skills",
      );
      writeFixtureFile({
        root: insideTargetFolder,
        path: "wiki/SKILL.md",
        content: "# Linked skills\n",
      });
      rmSync(join(realCoreFolder, "skills"), { recursive: true, force: true });
      symlinkSync(insideTargetFolder, join(realCoreFolder, "skills"));

      const interiorRefusal = captureWikiReadRefusal({
        run: () => {
          readInstalledPackageTextOptional(
            wikiRoot,
            "node_modules/agent-wiki-core/skills/wiki/SKILL.md",
          );
        },
      });
      expect(interiorRefusal.reason).toBe("linked-folder");

      const insideTargetFile = join(wikiRoot, "node_modules/.bun/real-tag");
      writeFileSync(
        insideTargetFile,
        `example-agent-wiki-core-${pinnedCommit.slice(0, 7)}\n`,
      );
      rmSync(join(realCoreFolder, ".bun-tag"));
      symlinkSync(insideTargetFile, join(realCoreFolder, ".bun-tag"));

      const leafRefusal = captureWikiReadRefusal({
        run: () => {
          readInstalledPackageTextOptional(
            wikiRoot,
            "node_modules/agent-wiki-core/.bun-tag",
          );
        },
      });
      expect(leafRefusal.reason).toBe("symbolic-link");

      const skillTargetFile = join(wikiRoot, "node_modules/.bun/real-skill.md");
      writeFileSync(skillTargetFile, "# Linked leaf skill\n");
      const realSkillsFolder = join(wikiRoot, "node_modules/.bun/real-skills");
      writeFixtureFile({
        root: realSkillsFolder,
        path: "wiki/SKILL.md",
        content: "# Skill\n",
      });
      rmSync(join(realCoreFolder, "skills"), { recursive: true, force: true });
      mkdirSync(join(realCoreFolder, "skills/wiki"), { recursive: true });
      symlinkSync(
        skillTargetFile,
        join(realCoreFolder, "skills/wiki/SKILL.md"),
      );

      const skillLeafRefusal = captureWikiReadRefusal({
        run: () => {
          readInstalledPackageTextOptional(
            wikiRoot,
            "node_modules/agent-wiki-core/skills/wiki/SKILL.md",
          );
        },
      });
      expect(skillLeafRefusal.reason).toBe("symbolic-link");
    },
  });
});

test("readInstalledPackageTextOptional refuses package symlink to regular file and installFindings refuses symlinked node_modules", () => {
  withIsolatedConsumerWiki({
    check: ({ wikiRoot, outsideFolder }) => {
      const insideFile = join(wikiRoot, "node_modules/.bun/not-a-folder.txt");
      writeFileSync(insideFile, "file\n");
      rmSync(join(wikiRoot, "node_modules/agent-wiki-core"));
      symlinkSync(insideFile, join(wikiRoot, "node_modules/agent-wiki-core"));

      const fileRefusal = captureWikiReadRefusal({
        run: () => {
          readInstalledPackageTextOptional(
            wikiRoot,
            "node_modules/agent-wiki-core/.bun-tag",
          );
        },
      });
      expect(fileRefusal.reason).toBe("not-regular");

      const altNodeModules = join(outsideFolder, "alt-node-modules");
      mkdirSync(altNodeModules, { recursive: true });
      rmSync(join(wikiRoot, "node_modules"), { recursive: true, force: true });
      symlinkSync(altNodeModules, join(wikiRoot, "node_modules"));

      const guardRefusal = captureWikiReadRefusal({
        run: () => {
          installFindings(wikiRoot);
        },
      });
      expect(guardRefusal.reason).toBe("linked-folder");
      expect(guardRefusal.message).toContain("Repair:");
    },
  });
});

test("isolated linker layout with top-level kernel escaping node_modules returns a nested-kernel finding", () => {
  withIsolatedConsumerWiki({
    check: ({ wikiRoot, outsideFolder }) => {
      const escapedKernel = join(outsideFolder, "escaped-top-kernel");
      writeFixtureFile({
        root: escapedKernel,
        path: "package.json",
        content: JSON.stringify({ name: "agent-cli-kernel" }),
      });
      rmSync(join(wikiRoot, "node_modules/agent-cli-kernel"));
      symlinkSync(
        escapedKernel,
        join(wikiRoot, "node_modules/agent-cli-kernel"),
      );

      const finding = expectSingleNestedKernelFinding({
        findings: installFindings(wikiRoot),
      });
      expect(finding.path).toBe("node_modules/agent-cli-kernel");
      expect(finding.repair).toContain("bun install");
    },
  });
});

test("resolvePackageFolderEntry refuses symlinked intermediate ancestor and symlinked node_modules", () => {
  const wikiRoot = testFolder("resolve-entry-linked-ancestor-");
  const outsideRoot = testFolder("resolve-entry-outside-");
  try {
    writeFixtureFile({
      root: outsideRoot,
      path: "store/node_modules/agent-cli-kernel/package.json",
      content: JSON.stringify({ name: "agent-cli-kernel" }),
    });
    mkdirSync(join(wikiRoot, "node_modules/.bun"), { recursive: true });
    symlinkSync(
      join(outsideRoot, "store"),
      join(wikiRoot, "node_modules/.bun/store"),
    );

    const linkedAncestorOutcome = resolvePackageFolderEntry({
      nodeModulesPath: join(wikiRoot, "node_modules"),
      entryPath: join(
        wikiRoot,
        "node_modules/.bun/store/node_modules/agent-cli-kernel",
      ),
      realRoot: wikiRoot,
      originalPath: "node_modules/.bun/store/node_modules/agent-cli-kernel",
    });
    expect(linkedAncestorOutcome.kind).toBe("refused");
    if (linkedAncestorOutcome.kind === "refused") {
      expect(linkedAncestorOutcome.reason).toBe("linked-folder");
      expect(linkedAncestorOutcome.message).toContain("Repair:");
    }

    writeFixtureFile({
      root: outsideRoot,
      path: "alt-nm/agent-cli-kernel/package.json",
      content: JSON.stringify({ name: "agent-cli-kernel" }),
    });
    rmSync(join(wikiRoot, "node_modules"), { recursive: true, force: true });
    symlinkSync(join(outsideRoot, "alt-nm"), join(wikiRoot, "node_modules"));

    const linkedNodeModulesOutcome = resolvePackageFolderEntry({
      nodeModulesPath: join(wikiRoot, "node_modules"),
      entryPath: join(wikiRoot, "node_modules/agent-cli-kernel"),
      realRoot: wikiRoot,
      originalPath: "node_modules/agent-cli-kernel",
    });
    expect(linkedNodeModulesOutcome.kind).toBe("refused");
    if (linkedNodeModulesOutcome.kind === "refused") {
      expect(linkedNodeModulesOutcome.reason).toBe("linked-folder");
      expect(linkedNodeModulesOutcome.message).toContain("Repair:");
    }
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
    rmSync(outsideRoot, { recursive: true, force: true });
  }
});

test("resolvePackageFolderEntry refuses out-of-bounds paths and handles missing or non-folder ancestors", () => {
  const wikiRoot = testFolder("resolve-entry-bounds-");
  const outsideRoot = testFolder("resolve-entry-bounds-outside-");
  try {
    writeFixtureFile({
      root: outsideRoot,
      path: "agent-cli-kernel/package.json",
      content: JSON.stringify({ name: "agent-cli-kernel" }),
    });
    mkdirSync(join(wikiRoot, "node_modules"), { recursive: true });
    mkdirSync(join(wikiRoot, "other-modules/agent-cli-kernel"), {
      recursive: true,
    });

    const nodeModulesPath = join(wikiRoot, "node_modules");
    const outOfBoundsCases = [
      {
        nodeModulesPath,
        entryPath: join(outsideRoot, "agent-cli-kernel"),
        originalPath: "../agent-cli-kernel",
      },
      {
        nodeModulesPath,
        entryPath: nodeModulesPath,
        originalPath: "node_modules",
      },
      {
        nodeModulesPath: join(wikiRoot, "other-modules"),
        entryPath: join(wikiRoot, "other-modules/agent-cli-kernel"),
        originalPath: "other-modules/agent-cli-kernel",
      },
    ];
    for (const item of outOfBoundsCases) {
      const outcome = resolvePackageFolderEntry({
        ...item,
        realRoot: wikiRoot,
      });
      expect(outcome.kind).toBe("refused");
      if (outcome.kind === "refused") {
        expect(outcome.reason).toBe("linked-folder");
      }
    }

    const missingAncestorOutcome = resolvePackageFolderEntry({
      nodeModulesPath,
      entryPath: join(
        wikiRoot,
        "node_modules/.bun/missing-store/node_modules/agent-cli-kernel",
      ),
      realRoot: wikiRoot,
      originalPath:
        "node_modules/.bun/missing-store/node_modules/agent-cli-kernel",
    });
    expect(missingAncestorOutcome).toEqual({ kind: "missing" });

    writeFileSync(join(wikiRoot, "node_modules/.bun"), "not a folder\n");
    const nonFolderOutcome = resolvePackageFolderEntry({
      nodeModulesPath,
      entryPath: join(
        wikiRoot,
        "node_modules/.bun/store/node_modules/agent-cli-kernel",
      ),
      realRoot: wikiRoot,
      originalPath: "node_modules/.bun/store/node_modules/agent-cli-kernel",
    });
    expect(nonFolderOutcome.kind).toBe("refused");
    if (nonFolderOutcome.kind === "refused") {
      expect(nonFolderOutcome.reason).toBe("not-regular");
    }
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
    rmSync(outsideRoot, { recursive: true, force: true });
  }
});
