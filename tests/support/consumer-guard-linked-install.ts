import { expect } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { InstallFinding } from "../../src/consumer-guard/index.ts";
import { resolvePackageFolderEntry } from "../../src/shared/installed-package.ts";
import {
  WikiReadRefusal,
  readInstalledPackageTextOptional,
} from "../../src/shared/wiki-read.ts";
import { testFolder } from "./test-folder.ts";

export const pinnedCommit = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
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

export function writeFixtureFile(input: {
  readonly root: string;
  readonly path: string;
  readonly content: string;
}): void {
  const fullPath = join(input.root, input.path);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, input.content);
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

type IsolatedWikiFixture = {
  readonly wikiRoot: string;
  readonly realCoreFolder: string;
  readonly outsideFolder: string;
};

type IsolatedWikiInput = {
  readonly siblingKernelMode?:
    | "matching"
    | "diverged"
    | "missing"
    | "outside-node-modules"
    | "dangling";
  readonly includeTopLevelKernel?: boolean;
  readonly hoistedNestedKernel?: boolean;
  readonly check: (fixture: IsolatedWikiFixture) => void;
};

export function createRelativeSymlink(input: {
  readonly targetPath: string;
  readonly linkPath: string;
}): void {
  mkdirSync(dirname(input.linkPath), { recursive: true });
  symlinkSync(
    relative(dirname(input.linkPath), input.targetPath),
    input.linkPath,
  );
}

export function captureWikiReadRefusal(input: {
  readonly run: () => void;
}): WikiReadRefusal {
  try {
    input.run();
  } catch (error) {
    if (error instanceof WikiReadRefusal) return error;
    throw error;
  }
  throw new Error("Expected WikiReadRefusal, but no error was thrown.");
}

export function expectInstalledPackageReadRefusal(input: {
  readonly wikiRoot: string;
  readonly path: string;
  readonly reason: WikiReadRefusal["reason"];
}): WikiReadRefusal {
  const refusal = captureWikiReadRefusal({
    run: () => {
      readInstalledPackageTextOptional(input.wikiRoot, input.path);
    },
  });
  expect(refusal.reason).toBe(input.reason);
  expect(refusal.message).toContain("Repair:");
  return refusal;
}

export function expectRefusedPackageFolderEntry(input: {
  readonly nodeModulesPath?: string;
  readonly entryPath?: string;
  readonly realRoot: string;
  readonly originalPath: string;
  readonly reason:
    | "linked-folder"
    | "not-regular"
    | "symbolic-link"
    | "outside-root";
}): string {
  const outcome = resolvePackageFolderEntry({
    nodeModulesPath:
      input.nodeModulesPath ?? join(input.realRoot, "node_modules"),
    entryPath: input.entryPath ?? join(input.realRoot, input.originalPath),
    realRoot: input.realRoot,
    originalPath: input.originalPath,
  });
  expect(outcome.kind).toBe("refused");
  if (outcome.kind !== "refused") {
    throw new Error(`Expected refused outcome, got ${outcome.kind}.`);
  }
  expect(outcome.reason).toBe(input.reason);
  expect(outcome.message).toContain("Repair:");
  return outcome.message;
}

export function expectSingleNestedKernelFinding(input: {
  readonly findings: readonly InstallFinding[];
}): InstallFinding {
  expect(input.findings).toHaveLength(1);
  const [finding] = input.findings;
  if (finding === undefined) {
    throw new Error("Expected one nested-kernel finding, got none.");
  }
  expect(finding.kind).toBe("nested-kernel");
  expect(finding.detail.length).toBeGreaterThan(0);
  expect(finding.repair.length).toBeGreaterThan(0);
  return finding;
}

export function withTempWikiFolders(input: {
  readonly prefix: string;
  readonly check: (roots: {
    readonly wikiRoot: string;
    readonly outsideRoot: string;
  }) => void;
}): void {
  const wikiRoot = testFolder(`${input.prefix}wiki-`);
  const outsideRoot = testFolder(`${input.prefix}outside-`);
  try {
    input.check({ wikiRoot, outsideRoot });
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
    rmSync(outsideRoot, { recursive: true, force: true });
  }
}

export function withIsolatedConsumerWiki(input: IsolatedWikiInput): void {
  const wikiRoot = testFolder("consumer-guard-isolated-");
  const outsideFolder = testFolder("consumer-guard-outside-");
  const siblingMode = input.siblingKernelMode ?? "matching";
  const includeTopLevelKernel = input.includeTopLevelKernel ?? true;
  try {
    writeFixtureFile({
      root: wikiRoot,
      path: "package.json",
      content: defaultPackageJson(),
    });
    writeFixtureFile({
      root: wikiRoot,
      path: "bun.lock",
      content: defaultBunLock(),
    });
    writeFixtureFile({
      root: wikiRoot,
      path: ".agents/skills/wiki/SKILL.md",
      content: shippedPointerBody,
    });

    const coreStorePrefix = `node_modules/.bun/${coreStoreName}/node_modules/agent-wiki-core`;
    writeFixtureFile({
      root: wikiRoot,
      path: `${coreStorePrefix}/.bun-tag`,
      content: `example-agent-wiki-core-${pinnedCommit.slice(0, 7)}\n`,
    });
    writeFixtureFile({
      root: wikiRoot,
      path: `${coreStorePrefix}/skills/wiki/SKILL.md`,
      content: "# Wiki skill\n",
    });
    writeFixtureFile({
      root: wikiRoot,
      path: `${coreStorePrefix}/skills/wiki/pointer/SKILL.md`,
      content: shippedPointerBody,
    });
    if (input.hoistedNestedKernel === true) {
      writeFixtureFile({
        root: wikiRoot,
        path: `${coreStorePrefix}/node_modules/agent-cli-kernel/package.json`,
        content: JSON.stringify({ name: "agent-cli-kernel" }),
      });
    }

    const kernelAPrefix = `node_modules/.bun/${kernelStoreA}/node_modules/agent-cli-kernel`;
    writeFixtureFile({
      root: wikiRoot,
      path: `${kernelAPrefix}/package.json`,
      content: JSON.stringify({ name: "agent-cli-kernel" }),
    });

    const realCoreFolder = join(wikiRoot, coreStorePrefix);
    const realKernelA = join(wikiRoot, kernelAPrefix);
    createRelativeSymlink({
      targetPath: realCoreFolder,
      linkPath: join(wikiRoot, "node_modules/agent-wiki-core"),
    });
    if (includeTopLevelKernel) {
      createRelativeSymlink({
        targetPath: realKernelA,
        linkPath: join(wikiRoot, "node_modules/agent-cli-kernel"),
      });
    }

    const siblingKernelLink = join(
      wikiRoot,
      `node_modules/.bun/${coreStoreName}/node_modules/agent-cli-kernel`,
    );
    if (siblingMode === "matching") {
      createRelativeSymlink({
        targetPath: realKernelA,
        linkPath: siblingKernelLink,
      });
    } else if (siblingMode === "diverged") {
      const kernelBPrefix = `node_modules/.bun/${kernelStoreB}/node_modules/agent-cli-kernel`;
      writeFixtureFile({
        root: wikiRoot,
        path: `${kernelBPrefix}/package.json`,
        content: JSON.stringify({ name: "agent-cli-kernel" }),
      });
      createRelativeSymlink({
        targetPath: join(wikiRoot, kernelBPrefix),
        linkPath: siblingKernelLink,
      });
    } else if (siblingMode === "outside-node-modules") {
      const escapedKernel = join(outsideFolder, "agent-cli-kernel");
      writeFixtureFile({
        root: escapedKernel,
        path: "package.json",
        content: JSON.stringify({ name: "agent-cli-kernel" }),
      });
      symlinkSync(escapedKernel, siblingKernelLink);
    } else if (siblingMode === "dangling") {
      symlinkSync(
        join(wikiRoot, "node_modules/.bun/missing-kernel"),
        siblingKernelLink,
      );
    }

    input.check({ wikiRoot, realCoreFolder, outsideFolder });
  } finally {
    rmSync(wikiRoot, { recursive: true, force: true });
    rmSync(outsideFolder, { recursive: true, force: true });
  }
}
