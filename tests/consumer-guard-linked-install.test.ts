import { expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { installFindings } from "../src/consumer-guard/index.ts";
import { resolvePackageFolderEntry } from "../src/shared/installed-package.ts";
import { readInstalledPackageTextOptional } from "../src/shared/wiki-read.ts";
import {
  captureWikiReadRefusal,
  createRelativeSymlink,
  expectInstalledPackageReadRefusal,
  expectRefusedPackageFolderEntry,
  expectSingleNestedKernelFinding,
  pinnedCommit,
  withIsolatedConsumerWiki,
  withTempWikiFolders,
  writeFixtureFile,
} from "./support/consumer-guard-linked-install.ts";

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
      expect(finding.detail).toContain("different kernel commits");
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

test("isolated linker layout with missing top-level kernel when sibling exists returns a distinct nested-kernel finding", () => {
  withIsolatedConsumerWiki({
    includeTopLevelKernel: false,
    siblingKernelMode: "matching",
    check: ({ wikiRoot }) => {
      const finding = expectSingleNestedKernelFinding({
        findings: installFindings(wikiRoot),
      });
      expect(finding.detail).toContain(
        "node_modules/agent-cli-kernel is missing",
      );
      expect(finding.detail).toContain("agent-wiki-core");
      expect(finding.repair).toContain("pin agent-cli-kernel in package.json");
      expect(finding.repair).toContain("bun install --frozen-lockfile");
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
  withTempWikiFolders({
    prefix: "read-installed-scoped-",
    check: ({ wikiRoot }) => {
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

      expectInstalledPackageReadRefusal({
        wikiRoot,
        path: "node_modules/@scope/pkg/hello.txt",
        reason: "linked-folder",
      });
    },
  });
});

test("readInstalledPackageTextOptional refuses package symlinks escaping node_modules including lookalike prefix", () => {
  withTempWikiFolders({
    prefix: "read-installed-escape-",
    check: ({ wikiRoot, outsideRoot }) => {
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
        expectInstalledPackageReadRefusal({
          wikiRoot,
          path: "node_modules/agent-wiki-core/file.txt",
          reason: "linked-folder",
        });
      }
    },
  });
});

test("readInstalledPackageTextOptional refuses dangling package symlink, symlinked node_modules, and non-package symlinks", () => {
  withTempWikiFolders({
    prefix: "read-installed-dangling-",
    check: ({ wikiRoot }) => {
      mkdirSync(join(wikiRoot, "node_modules"), { recursive: true });
      symlinkSync(
        join(wikiRoot, "node_modules/.bun/does-not-exist"),
        join(wikiRoot, "node_modules/agent-wiki-core"),
      );
      expectInstalledPackageReadRefusal({
        wikiRoot,
        path: "node_modules/agent-wiki-core/.bun-tag",
        reason: "linked-folder",
      });

      writeFixtureFile({
        root: wikiRoot,
        path: "real-folder/file.txt",
        content: "inside\n",
      });
      symlinkSync(
        join(wikiRoot, "real-folder"),
        join(wikiRoot, "linked-folder"),
      );
      expectInstalledPackageReadRefusal({
        wikiRoot,
        path: "linked-folder/file.txt",
        reason: "linked-folder",
      });

      rmSync(join(wikiRoot, "node_modules"), { recursive: true, force: true });
      symlinkSync(
        join(wikiRoot, "real-folder"),
        join(wikiRoot, "node_modules"),
      );
      expectInstalledPackageReadRefusal({
        wikiRoot,
        path: "node_modules/agent-wiki-core/.bun-tag",
        reason: "linked-folder",
      });
    },
  });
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

      expectInstalledPackageReadRefusal({
        wikiRoot,
        path: "node_modules/agent-wiki-core/skills/wiki/SKILL.md",
        reason: "linked-folder",
      });

      const insideTargetFile = join(wikiRoot, "node_modules/.bun/real-tag");
      writeFileSync(
        insideTargetFile,
        `example-agent-wiki-core-${pinnedCommit.slice(0, 7)}\n`,
      );
      rmSync(join(realCoreFolder, ".bun-tag"));
      symlinkSync(insideTargetFile, join(realCoreFolder, ".bun-tag"));

      expectInstalledPackageReadRefusal({
        wikiRoot,
        path: "node_modules/agent-wiki-core/.bun-tag",
        reason: "symbolic-link",
      });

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

      expectInstalledPackageReadRefusal({
        wikiRoot,
        path: "node_modules/agent-wiki-core/skills/wiki/SKILL.md",
        reason: "symbolic-link",
      });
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

      expectInstalledPackageReadRefusal({
        wikiRoot,
        path: "node_modules/agent-wiki-core/.bun-tag",
        reason: "not-regular",
      });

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
  withTempWikiFolders({
    prefix: "resolve-entry-linked-",
    check: ({ wikiRoot, outsideRoot }) => {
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
      expectRefusedPackageFolderEntry({
        realRoot: wikiRoot,
        originalPath: "node_modules/.bun/store/node_modules/agent-cli-kernel",
        reason: "linked-folder",
      });

      writeFixtureFile({
        root: outsideRoot,
        path: "alt-nm/agent-cli-kernel/package.json",
        content: JSON.stringify({ name: "agent-cli-kernel" }),
      });
      rmSync(join(wikiRoot, "node_modules"), { recursive: true, force: true });
      symlinkSync(join(outsideRoot, "alt-nm"), join(wikiRoot, "node_modules"));
      expectRefusedPackageFolderEntry({
        realRoot: wikiRoot,
        originalPath: "node_modules/agent-cli-kernel",
        reason: "linked-folder",
      });
    },
  });
});

test("resolvePackageFolderEntry refuses out-of-bounds paths and handles missing or non-folder ancestors", () => {
  withTempWikiFolders({
    prefix: "resolve-entry-bounds-",
    check: ({ wikiRoot, outsideRoot }) => {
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
          entryPath: join(outsideRoot, "agent-cli-kernel"),
          originalPath: "../agent-cli-kernel",
        },
        { entryPath: nodeModulesPath, originalPath: "node_modules" },
        {
          nodeModulesPath: join(wikiRoot, "other-modules"),
          originalPath: "other-modules/agent-cli-kernel",
        },
      ];
      for (const item of outOfBoundsCases) {
        expectRefusedPackageFolderEntry({
          ...item,
          realRoot: wikiRoot,
          reason: "linked-folder",
        });
      }

      const missingPath =
        "node_modules/.bun/missing-store/node_modules/agent-cli-kernel";
      expect(
        resolvePackageFolderEntry({
          nodeModulesPath,
          entryPath: join(wikiRoot, missingPath),
          realRoot: wikiRoot,
          originalPath: missingPath,
        }),
      ).toEqual({ kind: "missing" });

      writeFileSync(join(wikiRoot, "node_modules/.bun"), "not a folder\n");
      expectRefusedPackageFolderEntry({
        realRoot: wikiRoot,
        originalPath: "node_modules/.bun/store/node_modules/agent-cli-kernel",
        reason: "not-regular",
      });
    },
  });
});

test("resolvePackageFolderEntry and readInstalledPackageTextOptional refuse EACCES during symlink realpath", () => {
  if (process.getuid?.() === 0) return;
  withTempWikiFolders({
    prefix: "resolve-entry-eacces-",
    check: ({ wikiRoot }) => {
      const lockedStore = join(wikiRoot, "node_modules/.bun/locked-core");
      try {
        writeFixtureFile({
          root: wikiRoot,
          path: "node_modules/.bun/locked-core/node_modules/agent-wiki-core/.bun-tag",
          content: "locked\n",
        });
        createRelativeSymlink({
          targetPath: join(lockedStore, "node_modules/agent-wiki-core"),
          linkPath: join(wikiRoot, "node_modules/agent-wiki-core"),
        });
        chmodSync(lockedStore, 0o000);

        const message = expectRefusedPackageFolderEntry({
          realRoot: wikiRoot,
          originalPath: "node_modules/agent-wiki-core",
          reason: "linked-folder",
        });
        expect(message).toContain("realpath");

        const refusal = expectInstalledPackageReadRefusal({
          wikiRoot,
          path: "node_modules/agent-wiki-core/.bun-tag",
          reason: "linked-folder",
        });
        expect(refusal.message).toContain("realpath");
      } finally {
        chmodSync(lockedStore, 0o755);
      }
    },
  });
});
